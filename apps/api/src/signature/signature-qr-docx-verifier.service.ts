import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
} from 'zxing-wasm/reader';

import {
  imageByteLimits,
  parseDocxFloatingDrawings,
  readAndValidateImage,
  resolveInternalImageTarget,
  type FloatingDrawingGeometry,
  type ParsedRelationship,
} from './docx-floating-drawing-parser.js';
import {
  qrVerificationError,
  SignatureQrDecoderUnavailableError,
} from './signature-qr-verification.errors.js';

const PROFILE_VERIFICATION_PATH = '/public/signature-verification/';
const DOCUMENT_VERIFICATION_PATH = '/public/document-verification/';
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const QR_READER_OPTIONS: ReaderOptions = {
  formats: ['QRCode'],
  maxNumberOfSymbols: 2,
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
};

let zxingInitialization: Promise<unknown> | null = null;

export interface SignatureQrSignerSnapshot {
  signerId: string;
  publicVerificationIdentifier: string;
}

export interface VerifySignatureQrDocxInput {
  docxBytes: Buffer;
  requiredSignerId: string;
  signerSnapshots: readonly SignatureQrSignerSnapshot[];
}

export interface VerifiedSignatureQrPlacement {
  signerId: string;
  persistentDrawingId: string;
  mediaChecksumSha256: string;
  verifiedIdentifierMatchesSnapshot: true;
  geometry: FloatingDrawingGeometry;
}

export interface VerifySignatureQrDocxResult {
  documentChecksumSha256: string;
  placements: VerifiedSignatureQrPlacement[];
}

@Injectable()
export class SignatureQrDocxVerifierService {
  constructor(private readonly configService: ConfigService) {}

  async verifyDocx(
    input: VerifySignatureQrDocxInput,
  ): Promise<VerifySignatureQrDocxResult> {
    const snapshots = validateSignerSnapshots(input);
    const allowedOrigin = this.readAllowedOrigin();
    const parsed = parseDocxFloatingDrawings(input.docxBytes);
    const imageLimits = imageByteLimits();
    const verifiedBySigner = new Map<string, VerifiedSignatureQrPlacement>();
    let imageBytesRead = 0;
    let sawOtherSignerQr = false;

    for (const drawing of parsed.drawings) {
      if (
        drawing.imageRelationshipIds.length === 0 &&
        !drawing.hasExternalImageRelationship
      ) {
        continue;
      }
      if (drawing.hasExternalImageRelationship) {
        throw qrVerificationError(
          'EXTERNAL_RELATIONSHIP',
          'External image relationships are not supported.',
        );
      }
      if (drawing.imageRelationshipIds.length !== 1) {
        throw qrVerificationError(
          'INVALID_RELATIONSHIP',
          'A floating QR drawing must reference exactly one embedded image.',
        );
      }

      const relationshipId = drawing.imageRelationshipIds[0]!;
      const relationship = parsed.relationshipsByPart
        .get(drawing.sourcePart)
        ?.get(relationshipId);
      const imagePart = resolveInternalImageTarget(
        drawing.sourcePart,
        relationship,
      );
      const image = readAndValidateImage(
        parsed.archive,
        imagePart,
        lookupContentType(parsed.contentTypes, imagePart),
        imageLimits.total - imageBytesRead,
      );
      imageBytesRead += image.bytes.length;
      if (imageBytesRead > imageLimits.total) {
        throw qrVerificationError(
          'RESOURCE_LIMIT_EXCEEDED',
          'DOCX image parts exceed the supported expanded size limit.',
        );
      }

      const qrResults = await this.decodeQr(image.bytes);
      if (qrResults.length === 0) continue;
      if (
        qrResults.length > 1 ||
        qrResults.some((result) => result.format !== 'QRCode')
      ) {
        throw qrVerificationError(
          'QR_AMBIGUOUS',
          'Floating drawing contains more than one QR code.',
        );
      }

      const identifier = parseSignerProfileQr(
        qrResults[0]!.text,
        allowedOrigin,
      );
      const signer = snapshots.get(identifier);
      if (!signer) {
        throw qrVerificationError(
          'QR_PAYLOAD_MISMATCH',
          'QR payload does not match a signer identity in this request.',
        );
      }
      if (signer.signerId !== input.requiredSignerId) {
        sawOtherSignerQr = true;
      }
      if (
        drawing.persistentDrawingIdState !== 'VALID' ||
        drawing.persistentDrawingId === null
      ) {
        throw qrVerificationError(
          'INVALID_DRAWING_ID',
          'Signer QR drawing does not have a valid persistent UUID.',
        );
      }
      const geometry = drawing.geometry;
      if (
        !geometry ||
        !Number.isSafeInteger(geometry.widthEmu) ||
        !Number.isSafeInteger(geometry.heightEmu) ||
        geometry.widthEmu <= 0 ||
        geometry.heightEmu <= 0
      ) {
        throw qrVerificationError(
          'INVALID_DRAWING_GEOMETRY',
          'Signer QR drawing has invalid dimensions.',
        );
      }
      if (verifiedBySigner.has(signer.signerId)) {
        throw qrVerificationError(
          'QR_AMBIGUOUS',
          'More than one floating QR drawing matches the same signer.',
        );
      }
      verifiedBySigner.set(signer.signerId, {
        signerId: signer.signerId,
        persistentDrawingId: drawing.persistentDrawingId,
        mediaChecksumSha256: sha256(image.bytes),
        verifiedIdentifierMatchesSnapshot: true,
        geometry,
      });
    }

    if (!verifiedBySigner.has(input.requiredSignerId)) {
      throw qrVerificationError(
        sawOtherSignerQr ? 'QR_PAYLOAD_MISMATCH' : 'QR_NOT_FOUND',
        sawOtherSignerQr
          ? 'Floating QR payload does not match the active signer.'
          : 'A readable floating QR for the active signer was not found.',
      );
    }

    return {
      documentChecksumSha256: sha256(input.docxBytes),
      placements: [...verifiedBySigner.values()],
    };
  }

  private readAllowedOrigin(): string {
    const configured = this.configService
      .get<string>('SIGNATURE_PROFILE_PUBLIC_VERIFICATION_ORIGIN')
      ?.trim();
    if (!configured) {
      throw qrVerificationError(
        'UNSUPPORTED_VERIFICATION_ORIGIN',
        'Signature Profile verification origin is not configured.',
      );
    }

    try {
      const url = new URL(configured);
      if (
        url.protocol !== 'https:' ||
        url.origin !== configured.replace(/\/$/, '') ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw new Error('Invalid origin configuration.');
      }
      return url.origin;
    } catch {
      throw qrVerificationError(
        'UNSUPPORTED_VERIFICATION_ORIGIN',
        'Signature Profile verification origin is invalid.',
      );
    }
  }

  private async decodeQr(
    imageBytes: Buffer,
  ): Promise<Array<{ format: string; text: string }>> {
    await ensureZxingInitialized();
    try {
      return await readBarcodes(imageBytes, QR_READER_OPTIONS);
    } catch {
      throw qrVerificationError(
        'INVALID_IMAGE',
        'Floating drawing image could not be decoded.',
      );
    }
  }
}

function validateSignerSnapshots(
  input: VerifySignatureQrDocxInput,
): Map<string, SignatureQrSignerSnapshot> {
  if (!Buffer.isBuffer(input.docxBytes) || input.docxBytes.length === 0) {
    throw qrVerificationError('INVALID_DOCX', 'DOCX bytes are required.');
  }
  if (!input.requiredSignerId || input.signerSnapshots.length === 0) {
    throw qrVerificationError('QR_PAYLOAD_MISMATCH', 'Signer snapshot is missing.');
  }

  const byIdentifier = new Map<string, SignatureQrSignerSnapshot>();
  const signerIds = new Set<string>();
  for (const snapshot of input.signerSnapshots) {
    const identifier = snapshot.publicVerificationIdentifier.toLowerCase();
    if (
      !snapshot.signerId ||
      !UUID_V4.test(identifier) ||
      signerIds.has(snapshot.signerId) ||
      byIdentifier.has(identifier)
    ) {
      throw qrVerificationError(
        'QR_PAYLOAD_MISMATCH',
        'Server signer identity snapshots are invalid.',
      );
    }
    signerIds.add(snapshot.signerId);
    byIdentifier.set(identifier, {
      ...snapshot,
      publicVerificationIdentifier: identifier,
    });
  }
  if (!signerIds.has(input.requiredSignerId)) {
    throw qrVerificationError(
      'QR_PAYLOAD_MISMATCH',
      'Required signer identity snapshot was not found.',
    );
  }
  return byIdentifier;
}

function parseSignerProfileQr(payload: string, allowedOrigin: string): string {
  if (payload.length > 2048) {
    throw qrVerificationError(
      'QR_PAYLOAD_MISMATCH',
      'QR payload does not match a Signature Profile verification URL.',
    );
  }
  let url: URL;
  try {
    url = new URL(payload);
  } catch {
    throw qrVerificationError(
      'QR_PAYLOAD_MISMATCH',
      'QR payload does not match a Signature Profile verification URL.',
    );
  }

  if (url.origin !== allowedOrigin) {
    throw qrVerificationError(
      'UNSUPPORTED_VERIFICATION_ORIGIN',
      'QR payload uses an unsupported verification origin.',
    );
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.startsWith(DOCUMENT_VERIFICATION_PATH) ||
    !url.pathname.startsWith(PROFILE_VERIFICATION_PATH)
  ) {
    throw qrVerificationError(
      'QR_PAYLOAD_MISMATCH',
      'QR payload is not a Signature Profile verification URL.',
    );
  }

  const identifier = url.pathname.slice(PROFILE_VERIFICATION_PATH.length);
  if (!UUID_V4.test(identifier)) {
    throw qrVerificationError(
      'QR_PAYLOAD_MISMATCH',
      'QR payload does not contain a valid signer identifier.',
    );
  }
  return identifier;
}

function lookupContentType(
  contentTypes: Map<string, string>,
  partName: string,
): string | undefined {
  const override = contentTypes.get(partName);
  if (override) return override;
  const extension = partName.slice(partName.lastIndexOf('.') + 1).toLowerCase();
  return contentTypes.get(extension);
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function ensureZxingInitialized(): Promise<void> {
  if (!zxingInitialization) {
    zxingInitialization = (async () => {
      try {
        const wasmPath = fileURLToPath(
          import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'),
        );
        const wasmBytes = await readFile(wasmPath);
        const wasmBinary = Uint8Array.from(wasmBytes).buffer;
        await prepareZXingModule({
          overrides: { wasmBinary },
          fireImmediately: true,
        });
      } catch {
        throw new SignatureQrDecoderUnavailableError();
      }
    })();
  }
  await zxingInitialization;
}
