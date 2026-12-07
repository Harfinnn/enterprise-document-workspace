# EDW — Document Sharing in Version Management

Tanggal: 5 Desember 2026

## Status

**Implementasi sebagian selesai; Share to All terikat-scope untuk MANAGEMENT dan DEPARTMENT_HEAD ditunda.** Tombol Bagikan sekarang dipasang per versi dan membuka dialog version-specific. Direct Sharing mendukung policy IT_SUPERADMIN, DOCUMENT_CONTROL, MANAGEMENT, DEPARTMENT_HEAD, dan USER; validasi dilakukan pada backend. Permission source baseline `document.share` ditambahkan ke MANAGEMENT dan DEPARTMENT_HEAD. Permission endpoint `document.share`, guards, resource-level checks, dan F-02 per-version checks tetap dipertahankan.

Scope Share to All baru tetap tersedia untuk IT_SUPERADMIN dan DOCUMENT_CONTROL, sama seperti implementasi yang sudah tersimpan. Implementasi Share to All role-scoped bagi MANAGEMENT/DEPARTMENT_HEAD sengaja dihentikan sebelum perubahan kode karena schema aktif tidak dapat menyimpan cakupan penerima role/department. `DocumentVersion.sharedToAllAt/sharedToAllById` hanya merepresentasikan flag publikasi global dan actor. Menggunakannya untuk scope role baru akan memberi akses terlalu luas; menginferensikan scope dari role actor saat ini juga dapat mengubah audience lama saat role actor berubah. Tidak ada schema, migration, database, seed, atau reconcile yang dijalankan.

## Perubahan

### UI Version Management

- `VersionManagement.tsx:715-805` menampilkan aksi icon-only per versi dengan urutan View Details (`Info`), Edit Working Copy (`FilePenLine`), Preview (`Eye`), Download (`Download`), Bagikan (`Share2`). Aksi Mark Obsolete tetap ada sebagai ikon tambahan setelah Bagikan. Semua tombol baris memakai ukuran seragam, `title` tooltip, dan `aria-label`; layout memakai wrapping responsif.
- Modal sharing inline yang sebelumnya tertinggal di `DocumentWorkspace.tsx` beserta handler duplikat yang tidak pernah terpanggil dihapus; workspace tetap menaut ke Version Management. Satu dialog version-specific yang dapat dipakai ulang kini menjadi implementasi UI sharing aktif.
- `VersionShareButton.tsx:8-70` hanya menampilkan tombol untuk role dan permission yang sesuai, dokumen tidak obsolete, dan versi tidak obsolete. USER hanya untuk dokumen personal miliknya; DEPARTMENT_HEAD hanya untuk dokumen departemennya; IT_SUPERADMIN, DOCUMENT_CONTROL, dan MANAGEMENT tetap memerlukan `document.share`.
- Klik tombol meneruskan object versi yang tepat ke state `sharingVersion`, lalu membuka `DocumentVersionSharingDialog` di `VersionManagement.tsx:884`. Dialog memanggil route versi yang sama dengan implementasi sharing existing untuk search recipient, daftar grant aktif, share, revoke, dan Share to All IT/DC. Ada status loading, empty, error, serta success.
- MANAGEMENT dan DEPARTMENT_HEAD saat ini hanya mendapatkan opsi Share to Users. Tombol Share to All tidak ditampilkan bagi keduanya sampai cakupan audience bisa disimpan dengan aman.
- MANAGEMENT sekarang termasuk role pembaca Version Management di frontend (`dashboard.authorization.ts`) dan service backend (`documents.service.ts:4440-4460`); izin `document.version.read` tetap wajib. Role ini tidak ditambahkan ke Compare Version.

### Backend Direct Sharing

- `documents.service.ts:3492-3618` menetapkan scope actor memakai seluruh role dari database. IT_SUPERADMIN/DOCUMENT_CONTROL memiliki scope enterprise; MANAGEMENT dapat berbagi setelah lulus akses dokumen; DEPARTMENT_HEAD dibatasi ke dokumen DEPARTMENT pada department actor; USER tetap hanya owner dokumen PERSONAL miliknya. Pengguna multi-role menerima capability efektif role yang sesuai; role USER tetap dapat berbagi dokumen personal miliknya meskipun juga memegang role DEPARTMENT_HEAD.
- `documents.service.ts:3603-3618, 3641-3714, 3785-3876` memvalidasi penerima aktif berdasarkan profil otoritatif. IT_SUPERADMIN/DOCUMENT_CONTROL dapat memilih seluruh role; MANAGEMENT hanya penerima yang role-nya DEPARTMENT_HEAD dan/atau USER tanpa role lain; DEPARTMENT_HEAD hanya USER satu department; USER mempertahankan aturan F-04, yaitu USER aktif satu department. Department ID dari payload tidak dipakai.
- Direct share MANAGEMENT memerlukan akses dokumen dan versi target (`assertCanAccessDocumentVersion`) sehingga permission tidak memberi hak membaca versi lain. Pencabutan dibatasi ke versi/penerima dan mengikuti scope actor.
- Keenam route tetap menggunakan `@RequirePermissions('document.share')`; tidak ada endpoint sharing baru. Role guard tidak ditambahkan; otorisasi role dan resource tetap pada service.
- `rbac-baseline.ts:592,625` memberi `document.share` pada baseline source MANAGEMENT dan DEPARTMENT_HEAD. Katalog permission tidak diubah. Mapping database aktif tidak disentuh dan tidak otomatis berubah.

## Route yang digunakan

Semua route sudah ada di `DocumentsController` dan masih dilindungi `JwtAuthGuard`, `PermissionsGuard`, dan `document.share`:

| Method | Route | Operasi |
| --- | --- | --- |
| POST | `/documents/:id/versions/:versionId/shares` | Direct share versi kepada `userIds` terpilih. |
| GET | `/documents/:id/share-recipients?search=...` | Pencarian penerima yang lolos role/department policy. |
| GET | `/documents/:id/versions/:versionId/shares` | Daftar penerima versi. |
| DELETE | `/documents/:id/versions/:versionId/shares/:userId` | Cabut grant penerima pada versi tersebut. |
| POST | `/documents/:id/versions/:versionId/share-all` | Publikasi global existing, hanya IT_SUPERADMIN/DOCUMENT_CONTROL. |
| DELETE | `/documents/:id/versions/:versionId/share-all` | Cabut publikasi global existing, hanya IT_SUPERADMIN/DOCUMENT_CONTROL. |

Tidak ada perubahan pada DTO, schema Prisma, Controller route, atau permission decorator.

## Pengamanan F-02 dan batas resource

Semua operasi UI membawa `documentId` dan `versionId` baris terpilih. Direct grant tetap tersimpan pada `DocumentShare.documentVersionId`, bukan dokumen induk. Pembacaan detail/download/preview tetap tunduk pada pemeriksaan akses versi yang ada. Akses Management ke sharing tetap memerlukan resource/version access; pemeriksaan `document.version.read` dan `document.share` tetap berbeda. Tidak ada perubahan ke hak edit, upload revisi, mark obsolete, approval, atau publish master document.

## Cakupan Share to All yang perlu desain schema

Scope role baru tidak dapat dimodelkan aman dengan flag boolean global yang ada. Rancangan minimum sebelum melanjutkan bagian ini:

- Simpan enum audience snapshot pada `DocumentVersion`, misalnya `ALL_USERS`, `MANAGEMENT_APPROVERS`, atau `DEPARTMENT_USERS`.
- Simpan `sharedToAllDepartmentId` saat scope department-head dipakai, agar department yang diperbolehkan tetap sama meski assignment/department actor berubah.
- Pertahankan `sharedToAllById` untuk audit actor; saat membaca versi, backend memeriksa audience snapshot dan role/department penerima.
- Saat revoke, hapus/reset scope dan department snapshot bersama timestamp/actor; direct grants terpisah tidak ikut dicabut.
- IT_SUPERADMIN/DOCUMENT_CONTROL menggunakan audience `ALL_USERS`; MANAGEMENT memakai role DEPARTMENT_HEAD/USER dari semua department; DEPARTMENT_HEAD memakai USER pada department snapshot.

Penambahan field dan migration memerlukan rancangan serta persetujuan terpisah sesuai instruksi. Sampai itu tersedia, endpoint global Share to All tidak diperluas ke role baru.

## File berubah

- `apps/api/prisma/rbac-baseline.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/test/document-sharing-policy.spec.ts`
- `apps/api/test/documents-version-access.spec.ts`
- `apps/api/test/frontend-navigation-policy.spec.ts`
- `apps/api/test/frontend-version-sharing.spec.ts`
- `apps/web/src/components/dashboard/dashboard.authorization.ts`
- `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`
- `apps/web/src/components/dashboard/version-management/VersionManagement.tsx`
- `apps/web/src/components/dashboard/version-management/version-management.types.ts`
- `apps/web/src/components/dashboard/version-management/VersionShareButton.tsx`
- `apps/web/src/components/dashboard/version-management/DocumentVersionSharingDialog.tsx`
- `docs/architecture/EDW_DOCUMENT_SHARING_VERSION_MANAGEMENT_IMPLEMENTATION.md`

## Validasi aktual

- Targeted Vitest: **49 test lulus pada 4 file** (`document-sharing-policy`, `documents-version-access`, `frontend-version-sharing`, `frontend-navigation-policy`). Vitest dijalankan serial dengan temp directory workspace karena percobaan awal gagal rename temp file di lokasi sandbox (`EPERM`). Tidak menjalankan seluruh test suite.
- Backend TypeScript: `pnpm exec tsc --noEmit -p tsconfig.build.json` — lulus.
- Backend build: `pnpm run build` — lulus.
- Frontend TypeScript/build: `pnpm run build` — lulus; Vite menampilkan advisory chunk JavaScript minified sekitar 760 kB (>500 kB).
- `git diff --check` — lulus; Git menampilkan warning line-ending normal pada file workspace lain yang sudah berubah.
- Test menggunakan mocked Prisma dan server rendering; tidak membuktikan database PostgreSQL nyata, mapping permission database aktif, atau klik browser end-to-end.

## Operasional dan risiko tersisa

- Baseline source baru tidak otomatis memperbarui permission aktif MANAGEMENT/DEPARTMENT_HEAD. Mapping aktif belum diperiksa.
- PostgreSQL nyata untuk access/version sharing tetap belum diverifikasi.
- Share to All untuk MANAGEMENT/DEPARTMENT_HEAD belum diimplementasikan sampai desain audience snapshot/schema disetujui dan tersedia.
- Tidak ada migration, seed, RBAC reconcile, atau operasi database dalam pekerjaan ini.
