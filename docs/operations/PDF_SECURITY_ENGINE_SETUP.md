# PDF Security Engine — Setup & Local Testing

`PdfWatermarkFlattenerService` adalah infrastruktur backend internal di
`apps/api/src/signature-working-copy/pdf-watermark-flattener.service.ts` yang
mengonversi DOCX final (termasuk watermark Fase 1 dan QR) menjadi PDF
ter-flatten pada resolusi **300 DPI** (satu gambar full-page per halaman).

> Dokumen ini **hanya** untuk infrastruktur internal. Belum ada fitur atau
> endpoint publik *Download Final Document as PDF* yang diaktifkan.

## 1. Komponen yang Dibutuhkan

| Komponen | Implementasi | Env Variable | Default |
|---|---|---|---|
| DOCX → PDF converter | OpenDoc Node.js/WASM (`@casualoffice/opendoc`, package lokal `opendoc/packages/opendoc`) | — | package lokal (WASM `pkg/opendoc_bg.wasm` harus tersedia) |
| PDF page rasterizer | Poppler (`pdftoppm`) | `PDF_RASTERIZER_BINARY` | `pdftoppm` |
| Resolusi raster | — | `PDF_FLATTEN_DPI` | `300` |
| Timeout (ms) | — | `PDF_FLATTEN_TIMEOUT_MS` | `120000` |

> LibreOffice/`DOCX_CONVERTER_BINARY` **tidak lagi dipakai** oleh
> `PdfWatermarkFlattenerService` (PDF Security Engine). LibreOffice tetap
> dibutuhkan oleh `DocumentNormalizationService` / `DocumentNormalizationModule`
> (`DOCX_TO_PDF_CONVERTER`) untuk jalur normalisasi dokumen dan fitur lain yang
> memakainya.

## 2. Instalasi — Linux Production (Debian / Ubuntu)

Untuk PDF Security Engine:

```bash
sudo apt-get update
sudo apt-get install -y poppler-utils
```

Verifikasi:

```bash
pdftoppm -v
```

Untuk Alpine / container berbasis RPM, gunakan paket Poppler ekuivalen.
`libreoffice` hanya perlu dipasang jika `DocumentNormalizationService` atau
fitur lain yang memakai converter LibreOffice diaktifkan.

## 3. Instalasi — Windows Development

1. **OpenDoc Node.js/WASM:**
   - Package lokal ada di `opendoc/packages/opendoc` dan `apps/api` bergantung
     padanya lewat dependency `file:../../opendoc/packages/opendoc`.
   - Pastikan artifact WASM `opendoc/packages/opendoc/pkg/opendoc_bg.wasm`
     tersedia (dibangun oleh proses build OpenDoc); tidak ada executable
     eksternal untuk converter PDF Security Engine.
2. **Poppler:**
   - Unduh Poppler for Windows (mis. `Release-*-*.zip` dari `oschwartz10612/poppler-windows`) lalu ekstrak ke folder permanen, misalnya `C:\poppler-26.09.0`.
   - Lokasi executable: `C:\poppler-26.09.0\Library\bin\pdftoppm.exe`.
3. **Konfigurasi:**
   - Tambahkan folder `bin` Poppler ke `PATH`, **atau** isi variabel di `apps/api/.env`:
     ```env
     PDF_RASTERIZER_BINARY=C:\poppler-26.09.0\Library\bin\pdftoppm.exe
     PDF_FLATTEN_DPI=300
     PDF_FLATTEN_TIMEOUT_MS=120000
     ```
   - `DOCX_CONVERTER_BINARY` hanya diperlukan untuk jalur
     `DocumentNormalizationService` (LibreOffice), bukan PDF Security Engine.
4. **Verifikasi:**
   ```powershell
   & "C:\poppler-26.09.0\Library\bin\pdftoppm.exe" -v
   ```

## 4. Perilaku Fail-Closed & Kualitas

- Rasterisasi dilakukan **per halaman** (`-f N -l N -singlefile`) agar konsumsi
  RAM tetap terbatas satu halaman pada satu waktu.
- Dimensi, rasio, dan orientasi halaman (termasuk `/CropBox` dan `/Rotate`
  90°/270°) dipertahankan sama persis dengan PDF sumber.
- Output PDF menghapus `OCProperties`, `AcroForm`, dan `Annots`, sehingga
  watermark tidak menjadi objek teks, shape, anotasi, layer, atau image XObject
  terpisah.
- Jika OpenDoc converter atau `pdftoppm` tidak tersedia, timeout, atau
  menghasilkan output tidak valid, engine melempar exception
  (`ServiceUnavailableException` / `BadGatewayException`) dan **tidak pernah**
  mengembalikan PDF mentah.
- Buffer DOCX sumber tidak pernah diubah.

## 5. Pengujian Lokal

### Unit test (mock rasterizer; Poppler/OpenDoc diuji terpisah)

```powershell
pnpm --dir apps/api exec vitest run src/signature-working-copy/opendoc-docx.converter.spec.ts src/signature-working-copy/poppler-pdf-page-rasterizer.spec.ts src/signature-working-copy/pdf-watermark-flattener.service.spec.ts src/signature-working-copy/docx-completion-watermark.service.spec.ts
pnpm --dir apps/api exec tsc --noEmit -p tsconfig.build.json
```

### Pengujian integrasi nyata (setelah package OpenDoc/WASM dan `pdftoppm` terpasang)

1. Gunakan dokumen DOCX final hasil `DocxCompletionWatermarkService` (mode `all` dan `last`) yang sudah memuat QR.
2. Jalankan `PdfWatermarkFlattenerService.convertAndFlattenDocx(docxBytes, { dpi: 300 })`.
3. Periksa PDF hasil di **PDF Gear** dan **Nitro PDF**:
   - Jumlah halaman, ukuran, dan orientasi sesuai dokumen asli.
   - Watermark, teks, tabel, dan QR terlihat jelas dan tidak berubah posisi/warna/rotasi.
   - Watermark tidak dapat dipilih, digeser, atau dihapus sebagai objek terpisah.
   - File DOCX sumber tetap identik (checksum SHA-256 sama).
