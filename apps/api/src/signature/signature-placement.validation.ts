
import { BadRequestException } from '@nestjs/common';

export interface PageCropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedPlacementPage {
  pageIndex: number;
  width: number;
  height: number;
  rotation: number;
  cropBox: PageCropBox;
}

export interface PlacementInput {
  signerUserId: string;
  placementMode: 'OVERLAY' | 'APPENDIX';
  visualOrder: number;
  sourceSnapshotChecksum: string;
  coordinateVersion: number;
  pageIndex?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  pageWidth?: number;
  pageHeight?: number;
  pageRotation?: number;
  cropBox?: Record<string, unknown>;
}

export interface QrPlacementInput {
  placementMode: 'MANUAL';
  sourceSnapshotChecksum: string;
  coordinateVersion: number;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
  pageRotation: number;
  cropBox?: Record<string, unknown>;
}

export interface CanonicalSignerPlacement {
  signerUserId: string;
  placementMode: 'OVERLAY' | 'APPENDIX';
  visualOrder: number;
  sourceSnapshotChecksum: string;
  coordinateVersion: 1;
  pageIndex: number | null;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  pageWidth: number | null;
  pageHeight: number | null;
  pageRotation: number | null;
  cropBox: PageCropBox | null;
}

export interface CanonicalQrPlacement {
  placementMode: 'MANUAL';
  sourceSnapshotChecksum: string;
  coordinateVersion: 1;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
  pageRotation: number;
  cropBox: PageCropBox;
}

const SHA256 = /^[a-f0-9]{64}$/;
const TOLERANCE = 0.01;
const VALID_ROTATIONS = new Set([0, 90, 180, 270]);

export function readNormalizedPlacementPages(
  value: unknown,
  pageCount: number | null,
): NormalizedPlacementPage[] {
  if (
    !Array.isArray(value) ||
    !Number.isInteger(pageCount) ||
    pageCount! < 1 ||
    value.length !== pageCount
  ) {
    throw new BadRequestException(
      'Metadata geometri normalized PDF tidak lengkap.',
    );
  }

  return value.map((item, index) => {
    if (!isRecord(item) || !isRecord(item.cropBox)) {
      throw new BadRequestException(
        'Geometri halaman normalized PDF tidak valid.',
      );
    }

    const rawWidth = item.width;
    const rawHeight = item.height;
    const rotation = item.rotation;
    const cropBox = readCropBox(item.cropBox);

    if (
      item.pageIndex !== index ||
      !finitePositive(rawWidth) ||
      !finitePositive(rawHeight) ||
      !Number.isInteger(rotation) ||
      !VALID_ROTATIONS.has(rotation as number) ||
      !cropBox ||
      cropBox.x < -TOLERANCE ||
      cropBox.y < -TOLERANCE ||
      cropBox.x + cropBox.width > (rawWidth as number) + TOLERANCE ||
      cropBox.y + cropBox.height > (rawHeight as number) + TOLERANCE
    ) {
      throw new BadRequestException(
        'Geometri halaman normalized PDF tidak konsisten.',
      );
    }

    const swap = rotation === 90 || rotation === 270;

    return {
      pageIndex: index,
      width: swap ? cropBox.height : cropBox.width,
      height: swap ? cropBox.width : cropBox.height,
      rotation: rotation as number,
      cropBox,
    };
  });
}

export function canonicalizeSignerPlacements(
  placements: readonly PlacementInput[],
  checksum: string,
  pages: readonly NormalizedPlacementPage[],
): CanonicalSignerPlacement[] {
  if (!SHA256.test(checksum) || !Array.isArray(placements)) {
    throw new BadRequestException(
      'Checksum atau daftar placement tidak valid.',
    );
  }

  const signerIds = new Set<string>();
  const orders = new Set<number>();

  return placements.map((placement) => {
    if (
      !placement ||
      typeof placement.signerUserId !== 'string' ||
      signerIds.has(placement.signerUserId) ||
      !['OVERLAY', 'APPENDIX'].includes(placement.placementMode) ||
      !Number.isInteger(placement.visualOrder) ||
      placement.visualOrder < 1 ||
      orders.has(placement.visualOrder) ||
      placement.sourceSnapshotChecksum !== checksum ||
      placement.coordinateVersion !== 1
    ) {
      throw new BadRequestException(
        'Signature placement atau checksum PDF tidak valid.',
      );
    }

    signerIds.add(placement.signerUserId);
    orders.add(placement.visualOrder);

    if (placement.placementMode === 'APPENDIX') {
      rejectCoordinates(placement);

      return {
        signerUserId: placement.signerUserId,
        placementMode: 'APPENDIX',
        visualOrder: placement.visualOrder,
        sourceSnapshotChecksum: checksum,
        coordinateVersion: 1,
        pageIndex: null,
        x: null,
        y: null,
        width: null,
        height: null,
        pageWidth: null,
        pageHeight: null,
        pageRotation: null,
        cropBox: null,
      };
    }

    const page = readOverlayGeometry(placement, pages);

    return {
      signerUserId: placement.signerUserId,
      placementMode: 'OVERLAY',
      visualOrder: placement.visualOrder,
      sourceSnapshotChecksum: checksum,
      coordinateVersion: 1,
      pageIndex: page.pageIndex,
      x: placement.x!,
      y: placement.y!,
      width: placement.width!,
      height: placement.height!,
      pageWidth: page.width,
      pageHeight: page.height,
      pageRotation: page.rotation,
      cropBox: page.cropBox,
    };
  });
}

export function canonicalizeQrPlacement(
  placement: QrPlacementInput,
  checksum: string,
  pages: readonly NormalizedPlacementPage[],
): CanonicalQrPlacement {
  if (
    !placement ||
    placement.placementMode !== 'MANUAL' ||
    placement.sourceSnapshotChecksum !== checksum ||
    placement.coordinateVersion !== 1 ||
    !SHA256.test(checksum)
  ) {
    throw new BadRequestException(
      'QR placement harus MANUAL dan checksum PDF harus valid.',
    );
  }

  const page = readOverlayGeometry(placement, pages);

  if (
    !finiteNonNegative(placement.x) ||
    !finiteNonNegative(placement.y) ||
    !finitePositive(placement.width) ||
    !finitePositive(placement.height) ||
    placement.x + placement.width > page.width + TOLERANCE ||
    placement.y + placement.height > page.height + TOLERANCE
  ) {
    throw new BadRequestException(
      'Manual QR berada di luar area halaman.',
    );
  }

  return {
    placementMode: 'MANUAL',
    sourceSnapshotChecksum: checksum,
    coordinateVersion: 1,
    pageIndex: page.pageIndex,
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    pageWidth: page.width,
    pageHeight: page.height,
    pageRotation: page.rotation,
    cropBox: page.cropBox,
  };
}

function readOverlayGeometry(
  placement: PlacementInput | QrPlacementInput,
  pages: readonly NormalizedPlacementPage[],
): NormalizedPlacementPage {
  if (
    !Number.isInteger(placement.pageIndex) ||
    placement.pageIndex! < 0 ||
    placement.pageIndex! >= pages.length ||
    !finiteNonNegative(placement.x) ||
    !finiteNonNegative(placement.y) ||
    !finitePositive(placement.width) ||
    !finitePositive(placement.height)
  ) {
    throw new BadRequestException(
      'Koordinat placement tidak valid.',
    );
  }

  const page = pages[placement.pageIndex!]!;
  const submittedCrop = readCropBox(placement.cropBox);

  if (
    !closeEnough(placement.pageWidth, page.width) ||
    !closeEnough(placement.pageHeight, page.height) ||
    placement.pageRotation !== page.rotation ||
    !sameCropBox(submittedCrop, page.cropBox) ||
    placement.x! + placement.width! > page.width + TOLERANCE ||
    placement.y! + placement.height! > page.height + TOLERANCE
  ) {
    throw new BadRequestException(
      'Geometri placement tidak cocok dengan halaman PDF.',
    );
  }

  return page;
}

function rejectCoordinates(value: PlacementInput): void {
  if (
    [
      value.pageIndex,
      value.x,
      value.y,
      value.width,
      value.height,
      value.pageWidth,
      value.pageHeight,
      value.pageRotation,
      value.cropBox,
    ].some((entry) => entry !== undefined && entry !== null)
  ) {
    throw new BadRequestException(
      'Placement APPENDIX tidak boleh memuat koordinat halaman.',
    );
  }
}

function readCropBox(value: unknown): PageCropBox | null {
  if (!isRecord(value)) return null;

  const { x, y, width, height } = value;

  if (
    ![x, y, width, height].every(
      (item) => typeof item === 'number' && Number.isFinite(item),
    ) ||
    (width as number) <= 0 ||
    (height as number) <= 0
  ) {
    return null;
  }

  return {
    x: x as number,
    y: y as number,
    width: width as number,
    height: height as number,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function finiteNonNegative(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function finitePositive(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0
  );
}

function closeEnough(left: unknown, right: number): boolean {
  return (
    typeof left === 'number' &&
    Number.isFinite(left) &&
    Math.abs(left - right) <= TOLERANCE
  );
}

function sameCropBox(
  left: PageCropBox | null,
  right: PageCropBox,
): boolean {
  return (
    Boolean(left) &&
    closeEnough(left!.x, right.x) &&
    closeEnough(left!.y, right.y) &&
    closeEnough(left!.width, right.width) &&
    closeEnough(left!.height, right.height)
  );
}
