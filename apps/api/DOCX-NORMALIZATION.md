# DOCX Normalization Service

`DocumentNormalizationService` reads a DOCX snapshot from the existing private
`storage/` directory, validates its SHA-256 and OOXML ZIP structure, converts a
temporary copy with LibreOffice headless, validates the resulting PDF with
`pdf-lib`, and writes a separate private PDF under
`storage/normalized-documents/YYYY/MM/`. The DOCX snapshot is never modified or
removed. `sourceOrigin` (`EDITOR` or `EXTERNAL_UPLOAD`) is returned as
provenance; both origins use the same conversion pipeline.

## Runtime requirements

LibreOffice must be installed in the API runtime image/host. This repository
does not install the system binary. The current development environment did
not expose `soffice` or `libreoffice` on `PATH`, so real conversion requires an
environment with LibreOffice installed.

| Environment variable                  | Default                | Purpose                                                                |
| ------------------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| `DOCX_CONVERTER_BINARY`               | `soffice`              | Executable name or absolute path for LibreOffice.                      |
| `DOCX_CONVERSION_TIMEOUT_MS`          | `120000`               | Maximum time for each conversion process.                              |
| `DOCX_NORMALIZATION_MAX_SOURCE_BYTES` | `20971520`             | Maximum source DOCX size (20 MiB, matching the document upload limit). |
| `DOCX_NORMALIZATION_MAX_OUTPUT_BYTES` | `104857600`            | Maximum normalized PDF size (100 MiB).                                 |
| `DOCX_NORMALIZATION_TEMP_ROOT`        | OS temporary directory | Optional root for per-job private temporary directories.               |

Each conversion receives its own private temporary directory and LibreOffice
user profile. Concurrent requests do not share a profile or output path. When a
timeout or output limit is reached, the converter terminates LibreOffice and
its child processes (using a process group on Unix and `taskkill /T` on
Windows), then the normalization service removes that job's temporary files.
No partial output is accepted: the converter removes any stale output first,
and normalization checks the PDF header and parses the PDF before saving an
immutable copy.

If the binary is absent, the service returns an operational
`ServiceUnavailableException` that identifies the required configuration.
Structured process failure logs include reason, duration, timeout, exit code,
and truncated, sanitized stderr. Paths and common credential fields are
redacted; document bytes and signature material are never logged. Public error
responses do not include converter output.

## Dependency injection example

```ts
const result = await documentNormalizationService.normalizeDocx({
  sourceStorageKey: signatureRequest.snapshotStorageKey,
  sourceFileName: signatureRequest.snapshotFileName,
  expectedSourceChecksum: signatureRequest.snapshotChecksum,
  sourceOrigin: 'EDITOR',
});

// Persist/use these values in the later finalization stage. This service does
// not update SignatureRequest or SignatureDocumentArtifact.
result.normalizedPdfStorageKey;
result.normalizedPdfChecksumSha256;
result.pageCount;
result.converterName;
result.converterVersion;
```

The service is exported by `DocumentsModule`. It does not add a route, change
signature workflow state, create a database record, or expose a public URL.
