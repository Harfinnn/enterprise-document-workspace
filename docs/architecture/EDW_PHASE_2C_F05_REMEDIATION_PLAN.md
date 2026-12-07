# EDW Phase 2C — F-05 Audit Awal dan Remediation Plan

Tanggal: 4 Desember 2026
Status: audit read-only; belum diremediasi

## Ringkasan

F-05 masih terlihat pada source terkini. Backend policy pada endpoint dan service tetap memeriksa role, permission, serta akses resource. Mismatch utama ada pada visibility frontend: beberapa menu tidak mengikuti keseluruhan role/permission backend, tombol Version Management masih mengecualikan IT_SUPERADMIN, dan `DashboardLayout` membangun menu hanya dari satu primary role.

Temuan ini menyebabkan kontrol UI yang hilang atau link yang berakhir 403; source yang ditelusuri tidak menunjukkan bypass backend akibat visibility menu tersebut. Tidak ada kode atau konfigurasi aplikasi yang diubah dalam audit ini.

## Sumber yang Dibaca

- `docs/architecture/EDW_PHASE_2C_SECURITY_AUDIT.md`, temuan F-05 dan test yang direkomendasikan.
- `docs/architecture/EDW_PHASE_2C_REMEDIATION_STATUS.md`, status F-05 serta catatan F-03/F-04.
- `docs/architecture/EDW_PHASE_2C_F04_REMEDIATION.md`, untuk menilai perubahan sharing terbaru.
- Source frontend navigation/layout, DocumentWorkspace, dan DocumentComparison.
- Controller, service, serta auth guards terkait endpoint yang ditampilkan.

## Temuan dan Bukti Source Terkini

| Area | Frontend saat ini | Backend saat ini | Hasil audit |
| --- | --- | --- | --- |
| Overview | `dashboard.navigation.ts:30-34` tidak memberi `allowedRoles` atau permission; menu tampil bagi semua primary role. | `dashboard.controller.ts:15-23` memakai `JwtAuthGuard`, `RolesGuard`, dan `@RequireRoles('IT_SUPERADMIN')`. | **Mismatch:** non-IT melihat link tetapi akan menerima 403. Tidak ada bukti data overview terbuka. |
| Audit Log | `dashboard.navigation.ts:81-85` hanya mengizinkan IT_SUPERADMIN dan tidak menyaring `audit.read`. | `audit.controller.ts:20-22,30-51` menerima IT_SUPERADMIN atau DOCUMENT_CONTROL; setiap statistics/list/detail route memerlukan `audit.read`. | **Mismatch dua arah:** Document Control berizin bisa kehilangan menu; IT/DC tanpa permission masih melihat menu tetapi request ditolak. |
| Departments | `dashboard.navigation.ts:63-67` hanya mengizinkan IT_SUPERADMIN dan tidak menyaring permission. | `departments.controller.ts:40-54` menetapkan guard IT di class, lalu `GET /departments` mengganti role metadata menjadi IT/DC dan mensyaratkan `approval.workflow.manage`. | **Mismatch:** Document Control berizin tidak mendapat menu; role tanpa permission bisa melihatnya lalu ditolak. Nama permission yang dipakai endpoint adalah kondisi source saat ini; perbaikan makna permission termasuk F-06 dan tidak dicakup di sini. |
| Document Comparison | `dashboard.navigation.ts:97-101` hanya mengizinkan DOCUMENT_CONTROL dan tidak meminta permission. `DocumentComparison.tsx:42-47` sudah mengecek salah satu role IT/DC/Department Head serta `document.version.read`. | `documents.controller.ts:42-73` meminta `document.version.read`; `documents.service.ts:4275-4297` membatasi role ke IT_SUPERADMIN, DOCUMENT_CONTROL, DEPARTMENT_HEAD. | **Mismatch:** IT dan Department Head yang memenuhi backend policy tidak menemukan menu. User role DC tanpa permission dapat melihat menu tetapi ditolak API/component. |
| Version Management | `DocumentWorkspace.tsx:1323-1324,2298-2299` hanya menampilkan entry point untuk DOCUMENT_CONTROL atau DEPARTMENT_HEAD dengan `document.version.read`. | `documents.controller.ts:983-990` meminta `document.version.read`; `documents.service.ts:4374-4376` menjalankan `assertCanCompareDocuments()` dan `assertCanAccessDocument()`. Service allowlist pada `documents.service.ts:4288-4293` mencakup IT_SUPERADMIN, DOCUMENT_CONTROL, DEPARTMENT_HEAD. | **Mismatch:** IT_SUPERADMIN yang memenuhi permission dan resource access tetap tidak mendapat entry point. |
| Document Monitoring dan menu role sekunder | `dashboard.navigation.ts:137-142` sudah mensyaratkan MANAGEMENT dan `organizational-insights.read`. | F-03 mengonfirmasi ketiga endpoint memeriksa permission dan service tetap mensyaratkan MANAGEMENT. | Policy entry tersebut selaras untuk single-role; multi-role tetap dapat kehilangan menu karena layout hanya mengirim primary role ke navigation filter. |
| Navigation multi-role | `DashboardLayout.tsx:30-42,50-54` memilih satu role menurut prioritas tetap, lalu memanggil `getNavigationByRole(role, permissions)`. `dashboard.navigation.ts:188-198` menyaring satu role. | Backend Role/Permission checks menghitung role/permission user dari akun, bukan hanya primary role UI. | **Mismatch lintas menu:** permission atau role sekunder yang valid tidak dipertimbangkan untuk navigation. |

### Guard dan Batas Backend

- `RolesGuard` menolak request tanpa role metadata yang cocok; `PermissionsGuard` memanggil `PermissionService.hasAllPermissions` jika ada permission metadata. Guards tetap menjadi otorisasi API, bukan visibility UI.
- Compare/version endpoints mensyaratkan `document.version.read`; service juga mengizinkan hanya tiga role yang disebut di atas dan menjalankan pemeriksaan dokumen/versi. Membuka entry point frontend tidak mengubah pemeriksaan tersebut.
- Audit mensyaratkan role IT/DC dan `audit.read`.
- Department list mensyaratkan role IT/DC serta `approval.workflow.manage` pada source sekarang. F-06 menilai ketidaksesuaian semantik permission itu; F-05 tidak menggantinya dengan `department.read`.
- Overview mensyaratkan role IT_SUPERADMIN.

## Hubungan dengan F-01 sampai F-04

- **F-01:** wiring authentication AuthModule tidak menunjukkan hubungan langsung dengan visibility menu F-05. Endpoint tetap menggunakan guard yang dideklarasikan.
- **F-02:** pembatasan version-level access di service tetap berjalan. Menampilkan entry Version Management untuk IT_SUPERADMIN hanya membuka kontrol UI; request masih melewati permission, role, ownership/department/share, dan version scope backend.
- **F-03:** menu Document Monitoring sudah role+permission aware. Namun penggunaan primary role tunggal pada layout tetap menghilangkannya untuk akun yang memiliki role MANAGEMENT bersama role prioritas lebih tinggi.
- **F-04:** perubahan frontend DocumentWorkspace mensyaratkan `document.share` dan pemeriksaan role/ownership untuk kontrol sharing. Audit F-05 tidak menemukan konflik langsung; perbaikan navigation sebaiknya tidak melemahkan kondisi share itu.

**Status dokumen lain tidak sinkron:** laporan F-04 menyatakan F-04 selesai pada source, sesuai konteks remediation, tetapi tabel dan kesimpulan `EDW_PHASE_2C_REMEDIATION_STATUS.md:15,153` masih menyatakan F-04 belum diremediasi. File status tersebut tidak diubah dalam audit read-only ini.

## Skenario dan Dampak

1. USER atau Department Head melihat menu Overview karena item itu tanpa role gate, memilihnya, lalu menerima 403. Dampak utamanya kebingungan dan permukaan UI yang tidak konsisten; endpoint masih menolak akses.
2. DOCUMENT_CONTROL dengan `audit.read` tidak melihat Audit Log, sedangkan actor IT/DC tanpa `audit.read` masih melihat menu tetapi tidak dapat memuat data.
3. DOCUMENT_CONTROL yang memenuhi permission workflow tidak melihat Departments. Sebaliknya, pengguna IT/DC tanpa permission dapat melihat link dan gagal saat API memeriksa `approval.workflow.manage`.
4. IT_SUPERADMIN dan DEPARTMENT_HEAD dengan `document.version.read` tidak melihat menu Document Comparison; IT_SUPERADMIN juga tidak melihat tombol Version Management pada kedua entry point DocumentWorkspace.
5. Akun multi-role seperti MANAGEMENT+IT_SUPERADMIN memakai hanya IT sebagai primary role. Fitur yang hanya tersedia untuk role MANAGEMENT, seperti Document Monitoring, terhapus dari menu hasil filter walaupun backend mengakui role sekunder dan permission user.

Tidak ada skenario di atas yang dengan sendirinya melewati API guard. Dampaknya adalah fungsi sah terhalang atau menu salah tampil, bukan bukti kebocoran data backend.

## Rekomendasi Remediation Paling Aman

1. Buat satu predicate/helper frontend yang mengevaluasi `roles[]` lengkap dan `permissions[]` untuk entry navigation. Untuk item dengan `allowedRoles`, item tampil bila setidaknya satu role cocok; seluruh `requiredPermissions` tetap harus dimiliki. Pertahankan `getWorkspaceConfig`/primary role hanya untuk memilih konfigurasi workspace/default jika masih diperlukan.
2. Selaraskan menu dengan source backend tanpa mengubah controller, service, permission catalog, atau baseline:
   - Overview: IT_SUPERADMIN.
   - Audit Log: IT_SUPERADMIN atau DOCUMENT_CONTROL, serta `audit.read`.
   - Departments: IT_SUPERADMIN atau DOCUMENT_CONTROL, serta `approval.workflow.manage` sesuai route source saat ini. Perubahan ke permission baca harus dibahas pada F-06 terpisah.
   - Document Comparison: IT_SUPERADMIN, DOCUMENT_CONTROL, atau DEPARTMENT_HEAD, serta `document.version.read`.
   - Document Monitoring: pertahankan MANAGEMENT dan `organizational-insights.read`, tetapi pertimbangkan semua role user pada filter multi-role.
3. Ubah dua visibility condition Version Management di DocumentWorkspace agar mencakup IT_SUPERADMIN, DOCUMENT_CONTROL, DEPARTMENT_HEAD dan tetap mensyaratkan `document.version.read`. Jangan mengubah `assertCanAccessDocument`, service role allowlist, atau resource scope.
4. Pertahankan pemeriksaan permission di DocumentComparison. UI matrix hanya mencerminkan keputusan backend; ia bukan mekanisme otorisasi baru.
5. Jangan mengganti role/permission endpoint atau menyentuh F-06/F-07/F-08 dalam remediation F-05. Mapping database aktif F-03/F-04 juga tetap perlu diverifikasi terpisah.

## Test yang Disarankan untuk Tahap Implementasi

Frontend saat ini tidak memiliki script/test runner pada `apps/web/package.json`; hanya `dev`, `build`, `lint`, dan `preview`. Tambahkan pengujian policy navigation yang ringan sebelum melakukan perubahan:

- Unit matrix `getNavigationByRoles`: Overview IT saja; Audit tiap role yang diizinkan harus punya `audit.read`; Departments mengikuti role dan permission yang sedang diwajibkan API; Comparison untuk ketiga role hanya dengan `document.version.read`; Monitoring untuk MANAGEMENT hanya dengan permission terkait.
- Multi-role matrix: gabungan menu dari role sekunder tetap tersedia, permission tetap wajib, dan item dengan key sama tidak terduplikasi.
- DocumentWorkspace: IT_SUPERADMIN/DOCUMENT_CONTROL/DEPARTMENT_HEAD dengan permission melihat kedua entry Version Management; role lain atau permission yang hilang tidak melihatnya. Pastikan F-04 share button tetap mensyaratkan permission dan ownership/workspace.
- API regression: request comparison/version-management tetap ditolak tanpa `document.version.read`, role yang tidak diizinkan tetap ditolak service, serta resource di luar hak tetap ditolak. E2E ini membuktikan bahwa penambahan visibility tidak mengubah enforcement backend.
- Build TypeScript/frontend dan `git diff --check` setelah implementasi.

## Batas Audit

Audit ini memeriksa source terkini dan laporan terkait secara statis. Tidak ada test, build, query database, seed, reconcile, migration, atau operasi perubahan data yang dijalankan. Mapping permission aktif belum diverifikasi. F-05 belum diperbaiki dan belum boleh ditandai selesai.
