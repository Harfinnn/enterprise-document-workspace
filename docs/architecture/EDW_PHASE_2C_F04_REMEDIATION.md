# EDW Phase 2C — F-04 Remediation: Permission Operasi Sharing

Tanggal: 4 Desember 2026

## Ringkasan

F-04 telah diremediasi pada source code. Route operasi sharing sekarang mensyaratkan `document.share`. Baseline source role `USER` mendapat permission itu, sedangkan service membatasi pemilik USER pada dokumen personal miliknya dan penerima USER satu department. Role IT_SUPERADMIN dan DOCUMENT_CONTROL tetap memiliki jalur pengelolaan sharing yang sudah ada. `Share All` tetap merupakan publikasi global khusus kedua role tersebut.

Mapping permission database aktif belum diperiksa atau diubah. Baseline source tidak otomatis memperbarui database aktif.

## Root Cause

F-04 pada laporan Phase 2C mencatat bahwa endpoint create/list/revoke/direct share, pencarian penerima, dan Share All memakai `document.read`, padahal katalog permission sudah memiliki `document.share`. Service sebelumnya juga mengizinkan owner dengan role USER mengelola share tanpa membatasi workspace ke PERSONAL dan tidak membatasi penerima ke department pemilik.

## Kebijakan yang Diterapkan

- USER harus memiliki `document.share` untuk membuka operasi sharing.
- Service memuat status aktif, role, dan department actor dari database. USER hanya dapat mengelola share untuk dokumen `PERSONAL` yang `ownerId`-nya sama dengan actor. Dokumen obsolete ditolak.
- Department actor dari database menjadi acuan penerima. Payload tidak memiliki wewenang menetapkan department; service mencari penerima aktif dengan role USER dan, untuk owner USER biasa, department yang sama.
- Pencarian penerima menerapkan filter department dan role USER yang sama dengan operasi share.
- Role IT_SUPERADMIN dan DOCUMENT_CONTROL mempertahankan kewenangan direct sharing lintas department yang sudah ada. Service tetap memerlukan recipient aktif dengan role USER.
- Pencabutan direct share hanya menandai share aktif untuk pasangan dokumen, versi, dan penerima yang diminta. Ini tidak membuat grant baru atau membuka versi lain.
- `Share All`/pencabutan `Share All` tetap dibatasi pada IT_SUPERADMIN dan DOCUMENT_CONTROL melalui role check service. Permission `document.share` sendiri tidak memberi USER kewenangan publikasi global.
- Tidak ada permission edit, upload versi, approval, atau publish master document yang ditambahkan kepada USER oleh perubahan ini.

## Endpoint dan Jalur Sharing yang Diperiksa

Semua route di bawah memakai `JwtAuthGuard` dan `PermissionsGuard` controller-wide serta kini memiliki `@RequirePermissions('document.share')`:

| Method | Route | Handler | Pemeriksaan service |
| --- | --- | --- | --- |
| POST | `/documents/:id/versions/:versionId/shares` | `shareWithUsers` | Owner/workspace, status versi, penerima aktif/role/department; share tercatat untuk versi tertentu. |
| GET | `/documents/:id/share-recipients` | `searchShareRecipients` | Owner/workspace atau enterprise manager; penerima aktif role USER; department dibatasi bagi owner USER. |
| GET | `/documents/:id/versions/:versionId/shares` | `getDocumentShares` | Actor harus pemilik USER dokumen personal atau enterprise manager; daftar hanya share aktif pada versi tersebut. |
| DELETE | `/documents/:id/versions/:versionId/shares/:userId` | `revokeUserShare` | Otorisasi actor dan versi; update hanya share aktif untuk dokumen, versi, penerima yang diminta. |
| POST | `/documents/:id/versions/:versionId/share-all` | `shareAll` | Hanya IT_SUPERADMIN atau DOCUMENT_CONTROL; versi obsolete atau yang sudah dipublikasikan ditolak. |
| DELETE | `/documents/:id/versions/:versionId/share-all` | `unshareAll` | Hanya IT_SUPERADMIN atau DOCUMENT_CONTROL; pencabutan dibatasi ke versi terkait. |

DTO `ShareDocumentDto` hanya menerima `userIds` UUID yang unik. Tidak ada `departmentId` dari request yang dipakai untuk otorisasi. Pencarian codebase tidak menemukan jalur pembuatan `DocumentShare` lain di luar `DocumentsService.shareWithUsers`; akses penerima tetap diperiksa oleh policy versi yang sudah ada.

## Frontend

`DocumentWorkspace` menampilkan pengelolaan direct share jika pengguna memiliki `document.share` dan sesuai role/ownership dokumen. Untuk USER, UI mensyaratkan dokumen personal milik pengguna. UI Share All tetap memerlukan role IT_SUPERADMIN/DOCUMENT_CONTROL dan `document.share`. Ini hanya penyaringan tampilan; guard dan service backend tetap menjadi enforcement utama.

## File yang Diubah

- `apps/api/prisma/rbac-baseline.ts` — menambahkan `document.share` hanya ke baseline source role USER.
- `apps/api/src/documents/documents.controller.ts` — enam route sharing beralih dari `document.read` ke `document.share`.
- `apps/api/src/documents/documents.service.ts` — validasi workspace/ownership USER dan filter department/role penerima; mempertahankan hak enterprise manager serta role gate Share All.
- `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx` — visibilitas kontrol sharing mengikuti permission dan ownership/workspace.
- `apps/api/test/document-sharing-policy.spec.ts` — uji kebijakan service, baseline, penerima, role lama, Share All, serta revoke scope.
- `apps/api/test/document-sharing-permissions.e2e-spec.ts` — uji autentikasi dan permission decorator semua endpoint sharing.

## Validasi

- Backend unit/regression suite: `pnpm test` — **29 test lulus**.
- Test sharing dan pembatasan akses versi: **18 test lulus** pada run terarah; suite sharing mencakup validasi role/department, ownership, workspace, payload department, Share All, dan revoke.
- Sharing authorization e2e terarah: **3 test lulus** — anonymous ditolak pada semua enam route, `document.read` saja ditolak pada semua route, dan `document.share` melewati guard.
- Backend build (`pnpm run build` di `apps/api`): **lulus**.
- Frontend TypeScript/build (`pnpm run build` di `apps/web`): **lulus**. Bundler memberi warning ukuran chunk JavaScript >500 kB; build tetap berhasil.
- `git diff --check`: **lulus**; Git hanya mengeluarkan peringatan normal tentang normalisasi line ending pada file workspace lain yang sudah berubah.
- E2e sharing terarah memerlukan bind loopback dan dijalankan dengan izin loopback. Percobaan awal e2e suite penuh tidak dapat menyelesaikan request karena sandbox menolak bind ke `127.0.0.1` (`EACCES`); suite penuh tidak dijalankan ulang. Test sharing baru kemudian diuji terarah dan lulus.

## Risiko dan Verifikasi Tertunda

1. Mapping `document.share` pada role USER di database aktif belum diverifikasi atau diubah. Setelah proses deployment/operasional yang disetujui, mapping aktif harus diperiksa dan diperbarui melalui prosedur yang berlaku; seed atau reconcile tidak dijalankan di pekerjaan ini.
2. Tidak ada verifikasi terhadap PostgreSQL nyata. Test policy menggunakan Prisma mock; tidak membuktikan perilaku transaksi atau data database aktif.
3. Share All memakai permission yang sama pada endpoint tetapi tetap role-restricted pada service. Ini disengaja agar `document.share` USER tidak mengubah hak publikasi global.
4. Build frontend berhasil dengan warning ukuran chunk >500 kB yang tidak berkaitan dengan perubahan authorization.
