# EDW Document Sharing Review Remediation

Tanggal: 7 Desember 2026  
Status: source remediation selesai; validasi PostgreSQL dan migration tetap tertunda.

## Ringkasan

Tiga temuan review ditangani pada source: akses versi obsolete kini ditolak terlepas dari Direct Share, Audience Grant, owner, enterprise, department, atau legacy document sharing; `saveWorkingCopy()` mencatat `DOCUMENT_EDITED` bersama perubahan database dalam satu transaksi; dan pembuat audience grant dapat melihat grant miliknya untuk revoke setelah kehilangan role pembuat, selama permission `document.share` tetap berlaku.

Migration audience grant tidak diubah atau dijalankan. Database, seed, dan RBAC reconcile tidak disentuh.

## 1. Versi Obsolete

`assertCanAccessDocumentVersion()` selalu meminta versi dengan `isObsolete: false` sebelum melanjutkan akses. Pemeriksaan ini dilakukan juga bagi pengguna dengan full document access, sehingga owner, IT_SUPERADMIN, DOCUMENT_CONTROL, department access, document-level Share to All, dan direct document share tidak melewati penolakan versi obsolete.

Daftar versi di detail dokumen, Version Management, dan Compare menerapkan filter non-obsolete untuk semua pengguna. Daftar dokumen Compare mengabaikan versi obsolete ketika memeriksa legacy version Share to All atau Direct Share dan ketika menghitung jumlah versi. Compare POST memvalidasi kedua versi melalui pemeriksaan akses yang sama. Preview dan Download menggunakan `assertCanAccessDocumentVersion()` sebelum membaca file.

Jalur Working Copy juga menolak source version obsolete: pembuatan Working Copy dan Temporary Working Copy tetap memeriksa versi sumber; pembacaan, upload/edit, heartbeat, penyimpanan draft, publikasi langsung, daftar Working Copy, pengajuan approval, dan persetujuan publikasi memeriksa relasi `sourceVersion.isObsolete = false`. Penghapusan Temporary Working Copy tetap tersedia agar pengguna dapat membersihkan draft lama.

File/fungsi utama:

- `apps/api/src/documents/documents.service.ts`: `assertCanAccessDocumentVersion`, `findOne`, `getVersionManagement`, `getComparisonVersions`, `findComparisonDocuments`, `getVersionFile`, serta jalur Temporary/Working Copy.
- `apps/api/src/approvals/approvals.service.ts`: validasi source version saat submit dan saat approval akan memublikasikan Working Copy.
- `apps/api/test/documents-version-access.spec.ts`: direct share obsolete, pemblokiran lintas jalur baca/Compare/Preview/Download/Working Copy, full access, department access, dan source Working Copy.

Permission endpoint tidak diubah. Akses resource tetap memerlukan permission endpoint, ownership/department/workflow rules yang berlaku, dan versi aktif.

## 2. Audit `DOCUMENT_EDITED`

`saveWorkingCopy()` sekarang mengubah record Working Copy dan menulis `DOCUMENT_EDITED` melalui `AuditLogService.logInTransaction(tx, ...)` di transaksi Prisma yang sama. Metadata memuat actor, document, source version, Working Copy ID, nama file, dan ukuran file. Event ditulis setelah update berhasil; kegagalan update tidak menghasilkan event, dan kegagalan audit menggagalkan transaksi.

File baru disimpan sebelum transaksi sebagaimana alur sebelumnya. Jika transaksi gagal, file baru dibersihkan dan file Working Copy lama tidak dihapus. Penghapusan file lama tetap dilakukan sesudah transaksi berhasil. Jalur edit Temporary Working Copy yang sudah mencatat `DOCUMENT_EDITED` tidak ditambahkan event baru, sehingga satu request edit tidak menghasilkan event duplikat.

Test baru `apps/api/test/working-copy-edit-audit.spec.ts` mencakup save sukses dengan satu event, kegagalan update tanpa event, serta kegagalan audit yang menggagalkan transaksi. Simulasi rollback pada test adalah mock transaksi; rollback pada PostgreSQL nyata belum diverifikasi.

## 3. Revoke Audience Grant Setelah Role Berubah

`GET .../share-audiences` tetap dilindungi `document.share`. Service menggunakan pemeriksaan yang mengizinkan jalur owner grant, lalu membatasi hasil: IT_SUPERADMIN/DOCUMENT_CONTROL dan role yang saat ini berwenang mengelola sharing melihat grant sesuai policy; pengguna yang kehilangan role hanya menerima grant aktif yang `sharedByUserId`-nya sendiri. Endpoint revoke tetap mengizinkan pembuat grant atau IT_SUPERADMIN/DOCUMENT_CONTROL; pengguna lain ditolak.

Frontend menampilkan entry point Kelola Sharing kepada pemilik permission `document.share`, tetapi Share to Users dan Share to All hanya ditampilkan untuk kombinasi permission, role, status, ownership, dan department yang memang boleh membuat share. Dialog tidak memanggil endpoint Direct Share jika pengguna tidak lagi berwenang mengelolanya. Daftar audience tetap dimuat; tombol revoke hanya tampil untuk pembuat grant atau IT_SUPERADMIN/DOCUMENT_CONTROL. Backend tetap menjadi otoritas final.

Jika pengguna kehilangan permission `document.share` juga, guard tetap menolak daftar maupun revoke. Pemulihan semacam itu tetap mengikuti Role Management.

## 4. Review Migration (Tidak Diubah)

Migration `20261205090000_add_document_version_audience_grants` tetap selaras secara struktur dengan model Prisma: enum, tabel grant dan join, kolom, relasi FK, aturan delete, dan index sesuai schema. Backfill membuat grant legacy dari setiap `DocumentVersion.sharedToAllAt` yang terisi, mempertahankan actor lama (`sharedToAllById`) dan timestamp lama. `Document.sharedToAllAt` tidak disentuh.

Backfill tidak memiliki `NOT EXISTS` atau constraint unik yang mencegah pengulangan. Pada alur normal, migration hanya dijalankan sekali oleh migration runner; menjalankan ulang seluruh file biasanya gagal lebih awal pada pembuatan enum/tabel. Jika eksekusi parsial dipulihkan dengan menjalankan ulang sebagian backfill secara manual, duplikasi grant dapat terjadi. SQL tidak mendefinisikan prosedur rollback atau penanganan recovery; perilaku atomicity perlu dikonfirmasi pada migration runner yang digunakan.

`gen_random_uuid()` harus tersedia pada PostgreSQL target. Versi/extension server target belum diverifikasi. Sebelum migration production, lakukan backup konsisten dan pastikan restore dapat dipulihkan. Jalankan validasi pada PostgreSQL terisolasi sebagai tahap terpisah: rehearsal migration, jumlah row legacy versus grant hasil backfill, actor/timestamp, FK/index, rollback atau recovery dari kegagalan terkontrol, dan test akses setelah migrasi. Tidak ada migration atau pengujian database yang dijalankan pada remediation ini.

## 5. File Source yang Diubah

- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/approvals/approvals.service.ts`
- `apps/web/src/components/dashboard/version-management/VersionShareButton.tsx`
- `apps/web/src/components/dashboard/version-management/DocumentVersionSharingDialog.tsx`
- `apps/web/src/components/dashboard/version-management/VersionManagement.tsx`
- `apps/api/test/documents-version-access.spec.ts`
- `apps/api/test/document-sharing-policy.spec.ts`
- `apps/api/test/frontend-version-sharing.spec.ts`
- `apps/api/test/working-copy-edit-audit.spec.ts` (baru)
- `docs/architecture/EDW_DOCUMENT_SHARING_REVIEW_REMEDIATION.md` (baru)

Migration, Prisma schema, permission baseline, dan data database tidak diubah.

## 6. Validasi

- Test non-E2E: `pnpm exec vitest run --exclude '**/*.e2e-spec.ts'` — **14 file lulus, 99 test lulus**.
- Backend: `pnpm run build` pada `apps/api` — **lulus**.
- Frontend TypeScript/build: `pnpm run build` pada `apps/web` — **lulus**. Vite memberi warning chunk JavaScript 750.78 kB, di atas ambang 500 kB.
- E2E `document-sharing-permissions.e2e-spec.ts`: **3 test gagal dijalankan** karena server test tidak dapat bind/connect ke loopback (`EACCES 127.0.0.1`). Tidak diklaim lulus.
- `git diff --check` — exit code 0. Git mengeluarkan peringatan line-ending pada beberapa file workspace lain; tidak ada whitespace error.
- Test PostgreSQL/migration — **tidak dijalankan**, sesuai batasan operasi database.

Run Vitest pertama juga terhalang `EPERM` saat rename cache di lokasi temp sandbox. Rerun menggunakan direktori temp workspace berhasil.

## 7. Risiko yang Tersisa

1. Tidak ada bukti transaksi audit rollback pada PostgreSQL nyata; test hanya menguji kontrak transaksi dengan mock.
2. Migration/backfill, dukungan `gen_random_uuid()`, dan pemulihan dari eksekusi parsial belum diuji pada PostgreSQL terisolasi.
3. E2E guard sharing tetap terhalang pembatasan loopback `EACCES`.
4. Kegagalan audit download setelah transfer sukses tetap tidak dapat membatalkan file yang telah dikirim; kegagalan dicatat di log server.
5. Pencatatan `DOCUMENT_EDITED` untuk save Temporary Working Copy dan Working Copy biasa kini satu event per operasi masing-masing; audit end-to-end seluruh alur approval tetap memerlukan validasi integrasi.

Tidak ada halaman History baru, migration, seed, reconcile, SQL, atau perubahan database dalam pekerjaan ini.
