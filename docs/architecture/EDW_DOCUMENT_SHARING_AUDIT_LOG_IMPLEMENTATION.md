# EDW — Document Sharing and Audit Log Implementation

Tanggal: 5 Desember 2026  
Status: source implementation complete; database migration intentionally not executed.

## 1. Audit source sebelum perubahan

- `EDW_SHARE_TO_ALL_AUDIENCE_SCHEMA_DESIGN.md` menyarankan grant audience per versi, terpisah dari `DocumentShare` dan sharing global tingkat dokumen. Rekomendasi audience Management pada dokumen desain lama mencakup USER; kebijakan implementasi terbaru pada task ini menggantikannya: Management hanya Department Head.
- `EDW_DOCUMENT_SHARING_VERSION_MANAGEMENT_IMPLEMENTATION.md` mendokumentasikan direct sharing versi dan dialog yang sudah tersedia.
- `EDW_DOCUMENT_SHARING_VISIBILITY_AUDIT.md` tidak ditemukan pada repository saat pemeriksaan. Temuan visibility karena itu diverifikasi ulang langsung dari source.
- `DocumentsController` sudah menggunakan `JwtAuthGuard` dan `PermissionsGuard`; seluruh endpoint sharing tetap mensyaratkan `document.share`.
- `DocumentShare` menyimpan direct grant per `DocumentVersion`. `DocumentVersion.sharedToAllAt` hanya dapat menyimpan satu grant global dan tidak merekam role audience atau riwayat revoke.
- `AuditLogService.log()` menelan kegagalan pencatatan; `logInTransaction(tx, input)` menggunakan transaction client dan melempar kegagalan agar mutasi terkait ikut rollback. Audit Log controller dan halaman yang ada dipertahankan.

## 2. Kebijakan yang diterapkan

| Role pengirim | Share to All | Share to Users |
| --- | --- | --- |
| IT_SUPERADMIN | Semua pengguna/role dan department | Pengguna aktif ber-role dari semua department |
| DOCUMENT_CONTROL | Semua pengguna/role dan department | Pengguna aktif ber-role dari semua department |
| MANAGEMENT | Role DEPARTMENT_HEAD dari semua department | Hanya penerima yang seluruh rolenya DEPARTMENT_HEAD dari semua department |
| DEPARTMENT_HEAD | Role USER di snapshot department pengirim | Hanya penerima yang seluruh rolenya USER di department yang sama |
| USER | Ditolak | Hanya pemilik dokumen PERSONAL kepada penerima yang seluruh rolenya USER di department yang sama |

Validasi role, status akun, owner, department, dan version target dilakukan backend dari database. Role tambahan pada penerima yang berada di luar cakupan menyebabkan penolakan. Permission `document.share` tetap diwajibkan oleh controller/guard; permission sharing tidak mengubah `document.update`, `document.version.upload`, publish, atau hak edit.

## 3. Audience grant dan evaluasi akses

Schema menambahkan `DocumentVersionAudienceGrant` dan join `DocumentVersionAudienceRole`. Grant menyimpan versi, pembuat (nullable hanya untuk mempertahankan data historis apabila akun pengirim dihapus), scope, role audience, snapshot department, waktu dibuat, waktu revoke, dan penanda backfill `isLegacy`. Satu versi dapat memiliki beberapa grant aktif; revoke mengubah hanya grant ID yang dipilih.

- IT_SUPERADMIN/DOCUMENT_CONTROL menyimpan `ALL_USERS`.
- MANAGEMENT menyimpan `ROLE_SET` dengan role DEPARTMENT_HEAD.
- DEPARTMENT_HEAD menyimpan `DEPARTMENT_ROLE_SET`, role USER, dan department ID dari profil actor saat grant dibuat.
- USER tidak dapat membuat audience grant.
- Keanggotaan audience diperiksa terhadap role/departement penerima saat ini. Grant Management tidak memberi akses ke akun dengan role lain; grant Department Head berhenti cocok jika penerima berpindah department.
- Audience grant hanya memberi akses baca terhadap versi yang dipilih. Grant tidak menandai shell dokumen sebagai full access dan tidak memberi hak edit. Owner, department, enterprise, direct share, dan sharing global dokumen yang sudah ada tetap melalui aturan lama.
- Grant audience tidak dapat dibuat untuk versi/dokumen obsolete dan tidak memberikan akses versi obsolete. Revoke tetap dapat dilakukan.
- `Document.sharedToAllAt` tidak diubah. Flag `DocumentVersion.sharedToAllAt` tetap dibaca selama kompatibilitas migrasi; migration backfill mempertahankan flag aktif sebagai grant `ALL_USERS` bertanda `isLegacy`. Endpoint revoke lama mencabut flag dan grant backfill yang berkorelasi, sementara grant baru dicabut lewat grant ID.

Pemeriksaan evaluator digunakan pada akses versi, detail dokumen, Version Management, daftar versi Compare, isi Compare, preview/download, dan jalur pembuatan Working Copy yang memanggil pemeriksaan akses versi. Daftar workspace dan pencarian dokumen juga mengenali audience yang cocok agar resource dapat ditemukan tanpa membuka semua versi.

## 4. Integrasi Audit Log

Tidak ada tabel audit atau halaman History baru. Event disimpan ke infrastruktur `AuditLog` yang ada. Event mutasi share/revoke, edit file Working Copy, dan pembuatan versi memakai `AuditLogService.logInTransaction` di transaction mutasi yang sama. Kegagalan audit membatalkan operasi tersebut.

Event yang dicatat:

- `DOCUMENT_SHARED`: document/version dan ID penerima baru.
- `DOCUMENT_SHARED_TO_ALL`: document/version, grant ID, scope, role audience, snapshot department.
- `DOCUMENT_SHARE_REVOKED`: document/version dan ID penerima.
- `DOCUMENT_SHARE_TO_ALL_REVOKED`: document/version, grant ID/scope/role/snapshot, atau jumlah backfill legacy yang dicabut.
- `DOCUMENT_EDITED`: document/version sumber, Temporary Working Copy, nama file, ukuran file.
- `DOCUMENT_VERSION_PUBLISHED`: document/version, tipe dan nomor revisi, nama file, catatan perubahan.
- `DOCUMENT_DOWNLOADED`: document/version setelah callback transfer sukses.

Preview tidak menghasilkan event. Download dicatat dari callback sukses `Response.download`; jika pencatatan gagal sesudah transfer selesai, error dicatat ke server log (respons file yang sudah terkirim tidak dapat ditarik kembali).

Audit Log tetap mengikuti policy existing: `AuditController` memakai JWT, RolesGuard, PermissionsGuard, role IT_SUPERADMIN/DOCUMENT_CONTROL, dan `audit.read`; UI memakai halaman Audit Log yang sudah ada.

## 5. Endpoint terdampak

Semua route memakai guard controller existing dan permission `document.share` untuk operasi sharing:

| Method | Route | Perubahan |
| --- | --- | --- |
| POST | `/documents/:id/versions/:versionId/shares` | Direct share tetap per versi; audit transaksional dan validasi Management/USER strict |
| GET | `/documents/:id/share-recipients` | Management hanya melihat Department Head; filter database tetap otoritatif |
| GET | `/documents/:id/versions/:versionId/shares` | Daftar Direct Share dipertahankan |
| DELETE | `/documents/:id/versions/:versionId/shares/:userId` | Revoke Direct Share diaudit bersama mutasi |
| POST | `/documents/:id/versions/:versionId/share-all` | Membuat audience grant sesuai role, bukan menulis flag global baru |
| GET | `/documents/:id/versions/:versionId/share-audiences` | Route baru untuk daftar grant audience aktif |
| DELETE | `/documents/:id/versions/:versionId/share-all/:grantId` | Route baru untuk revoke grant tertentu oleh pembuat atau IT/DC |
| DELETE | `/documents/:id/versions/:versionId/share-all` | Kompatibilitas pencabutan flag global versi lama oleh IT/DC |
| GET | `/documents/:id/versions/:versionId/download` | Event setelah transfer sukses |
| PUT | `/documents/:id/temporary-working-copies/:temporaryCopyId` | Edit file dan audit dalam transaksi |
| POST | `/documents/:id/revisions` dan `/documents/:id/working-copies/:workingCopyId/publish` | Audit publikasi di transaction pembuatan versi |

Endpoint Compare Version tetap memakai `document.version.read`; download tetap memakai `document.download`; preview tetap memakai `document.read`. Tidak ada permission baru atau perubahan permission catalog/baseline.

## 6. Frontend

Dialog Version Management menampilkan tombol Share to All hanya untuk role yang diizinkan dan memiliki `document.share`: IT_SUPERADMIN, DOCUMENT_CONTROL, MANAGEMENT, dan DEPARTMENT_HEAD. USER hanya mendapat Direct Share bila kondisi owner dokumen personal yang sudah ada terpenuhi. Modal menjelaskan cakupan role, menampilkan seluruh audience grant aktif beserta pembuat/waktu, dan mengirim grant ID ketika revoke. Tombol aksi baris tetap icon-only. Backend tetap mengulangi semua validasi.

## 7. File perubahan

- `apps/api/prisma/schema.prisma`
- `apps/api/prisma/migrations/20261205090000_add_document_version_audience_grants/migration.sql`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/documents.controller.ts`
- `apps/api/src/authorization/route-policy-manifest.ts`
- `apps/web/src/components/dashboard/version-management/DocumentVersionSharingDialog.tsx`
- `apps/web/src/components/dashboard/version-management/VersionManagement.tsx`
- `apps/api/test/document-sharing-policy.spec.ts`
- `apps/api/test/document-sharing-audit.spec.ts`
- `apps/api/test/frontend-version-sharing.spec.ts`
- `apps/api/test/document-sharing-permissions.e2e-spec.ts`
- `apps/api/test/authorization-policy-completeness.spec.ts`

Dokumen audit visibilitas yang tidak tersedia tidak dibuat ulang dan tidak diubah.

## 8. Validasi dan batas yang belum diverifikasi

- `prisma generate --schema prisma/schema.prisma`: berhasil; hanya menghasilkan client dari schema, tanpa koneksi database.
- Backend `pnpm run build`: berhasil.
- Frontend `pnpm run build`: berhasil; Vite memberi warning bundle JavaScript melebihi 500 kB (750.12 kB minified), bukan kegagalan build.
- Test terarah: 54 test pada 5 file lulus, meliputi sharing policy, event audit (download sukses/gagal, no Preview, publish), frontend version sharing, version access, dan authorization route manifest.
- E2E `document-sharing-permissions.e2e-spec.ts` dicoba terpisah tetapi lingkungan menolak bind/listen loopback (`connect EACCES 127.0.0.1`); hasil E2E tidak diklaim lulus.
- Migration belum dijalankan dan tabel baru belum ada di database aktif. Aplikasi baru dapat menggunakan query model audience setelah migration disetujui dan diterapkan pada database target.
- Backfill, mapping Role/Department aktif, akses multi-role pada PostgreSQL nyata, rollback audit transaksi, dan transfer download nyata belum diverifikasi pada database/runtime aktual.
- `git diff --check` harus dijalankan sebelum review akhir.

Tidak ada migration, seed, RBAC reconcile, atau operasi database yang dijalankan.
