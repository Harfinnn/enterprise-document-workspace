# EDW Phase 2C — F-07 Remediation Plan

Tanggal: 4 Desember 2026
Status: audit source read-only; belum diremediasi

## Ringkasan Eksekutif

F-07 pada audit awal adalah `GET /users/departments` yang hanya memakai role IT_SUPERADMIN/DOCUMENT_CONTROL dan tidak meminta permission. Backend tetap memerlukan JWT dan role yang diizinkan, serta hanya mengembalikan department aktif dengan `id`, `code`, dan `name`; jadi ini bukan endpoint anonim atau akses seluruh role. Namun akses lookup tersebut tidak dapat dicabut melalui Permission Management.

Audit sesi menemukan dua masalah frontend yang terpisah dari F-07 endpoint: session bootstrap mempercayai snapshot `edw_user` dari `sessionStorage` tanpa memvalidasi token/profile ke server, dan refresh token tidak menyegarkan snapshot role/permission. Backend lebih kuat: `JwtStrategy` membaca ulang status user, semua role dan permission dari database pada setiap request JWT; `PermissionService` juga membaca effective permission dari seluruh role. Karena itu stale UI dapat menampilkan atau menyembunyikan fitur yang tidak sesuai, tetapi API yang memakai policy permission/role saat ini tetap menjadi enforcement. Pengecualian yang nyata adalah F-07 sendiri: role IT_SUPERADMIN/DOCUMENT_CONTROL dapat membaca lookup department tanpa capability permission.

F-05 sudah mengubah navigation agar memakai seluruh role dan semua permission yang diwajibkan item, dan F-06 sudah memisahkan department administration dari workflow options. Keduanya tidak memperbaiki bootstrap/refresh profile; F-06 juga tidak mengganti `/users/departments`, yang masih digunakan oleh User Management dan Document Workspace.

## Alur Authorization yang Diperiksa

1. `AuthService.login()` memuat role serta `RolePermission` untuk setiap `UserRole`, mengembalikan daftar role dan permission efektif; untuk login normal frontend lalu mengambil `/auth/me`.
2. `AuthService.getProfile()` mengembalikan semua role dan union permission unik dari semua role. Frontend menyimpan objek user pada `sessionStorage` dengan key `edw_user`.
3. Saat refresh, `AuthService.refresh()` merotasi refresh token, membaca user/roles/permissions terkini, dan memasukkan role/permission terkini ke access token. Response refresh hanya berisi token; `apiFetch()` mengganti token di storage, tetapi tidak memuat ulang profile.
4. Pada setiap request JWT, `JwtStrategy.validate()` mencari kembali user aktif dan seluruh role serta permission dari database. Ia tidak menggunakan role/permission claim JWT sebagai sumber otorisasi request. `PermissionsGuard` memanggil `PermissionService.hasAllPermissions()`, yang melakukan query permission efektif dari semua role.
5. Frontend navigation F-05 menerima semua role dan permission. `DashboardLayout` memakai primary role hanya untuk workspace/default menu; hak menu dibentuk dari seluruh role. Namun sidebar dan page memakai state `currentUser` lokal yang hanya diinisialisasi dari prop pertama.

## Temuan

### F-07.1 — Department lookup tidak permission-based

**Risiko:** LOW (sesuai audit awal; kontrol role tetap berlaku)

- **Root cause:** `UsersController.findDepartments()` hanya memiliki `@RequireRoles('IT_SUPERADMIN', 'DOCUMENT_CONTROL')`; ia tidak memiliki `@RequirePermissions`. `PermissionsGuard` melewati handler bila metadata permission tidak ada.
- **Bukti:** `apps/api/src/users/users.controller.ts:28-34,82-88`; `apps/api/src/auth/guards/permissions.guard.ts:24-32`; `apps/api/src/users/users.service.ts:243-263`.
- **Perilaku:** request harus terautentikasi, lalu salah satu role IT_SUPERADMIN/DOCUMENT_CONTROL cukup. Service hanya mengembalikan department aktif dengan kolom `id`, `code`, `name`; tidak melakukan department scoping tambahan.
- **Pemanggil aktual:** User Management mengambil daftar untuk filter/form melalui `user-management.service.ts:84-91` dan `UserManagement.tsx:205-216` / `UserEdit.tsx:60-66`. Document Workspace mengambil daftar untuk target upload lintas department melalui `DocumentWorkspace.tsx:244-246,1137-1163`.
- **Skenario:** IT_SUPERADMIN atau DOCUMENT_CONTROL yang kehilangan permission capability terkait tetap bisa memanggil endpoint langsung. UI tidak dapat mengunci akses ini karena enforcement backend memang role-only. Dampak datanya tetap terbatas pada direktori department aktif, bukan daftar user atau dokumen.
- **Multi-role:** RolesGuard memakai salah satu role yang cocok. IT_SUPERADMIN+USER atau DOCUMENT_CONTROL+USER tetap lolos; permission dari role sekunder tidak relevan karena route ini tidak meminta permission.
- **Konsistensi frontend/backend:** User Management navigation hanya mensyaratkan role IT_SUPERADMIN, sedangkan endpoint `GET /users` dan `/users/roles` juga mensyaratkan `user.read` (`users.controller.ts:31-34,38-67`; `dashboard.navigation.ts:54-58`). Karena itu IT user tanpa `user.read` dapat melihat menu tetapi request utama ditolak. Tombol Add User dirender tanpa pemeriksaan `user.create` (`UserManagement.tsx:290-301`), sementara backend `POST /users` meminta `user.create` (`users.controller.ts:45-59`). Ini mismatch UX, bukan bypass API.
- **F-06:** endpoint `/users/departments` tetap terpisah dari F-06 `GET /departments/workflow-options`; keduanya mempunyai capability berbeda. User Management dan Document Workspace masih memakai `/users/departments`; F-06 tidak meremediasi F-07.

### F-07.2 — Reload aplikasi mempercayai snapshot profile lokal

**Risiko:** MEDIUM untuk konsistensi UI/session; bukan bypass otorisasi backend yang terlihat.

- **Root cause:** initializer `dashboardUser` membaca `edw_user`, hanya memeriksa bahwa `permissions` berupa array, lalu langsung merender Dashboard. Ia tidak memvalidasi keberadaan access/refresh token, bentuk `roles`, masa berlaku, atau memuat ulang `/auth/me` saat aplikasi dibuka kembali.
- **Bukti:** `apps/web/src/App.tsx:101-121`; dashboard ditampilkan dari `dashboardUser` pada `App.tsx:907`.
- **Perilaku dan skenario:** setelah role/permission dicabut atau akun dinonaktifkan, browser reload masih dapat memunculkan menu berdasarkan snapshot lama sampai ada request yang gagal. Snapshot rusak dengan `permissions` valid tetapi `roles` hilang juga lolos initializer; `DashboardLayout.getPrimaryRole()` memanggil `user.roles.some()` (`DashboardLayout.tsx:38-43`) dan dapat crash.
- **Multi-role:** F-05 telah memperbaiki keputusan navigation agar memakai semua role yang tersedia dalam snapshot. Snapshot usang dapat tetap memasukkan role sekunder lama atau kehilangan role baru; semua menu tetap dapat tidak sesuai sampai profile disegarkan.
- **Backend:** request API memakai token yang tervalidasi; JwtStrategy menolak user tidak aktif/tidak ditemukan dan membangun role saat ini dari database. Endpoint dengan permission/role guards kemudian menolak hak yang sudah dicabut. UI stale tidak memberikan otorisasi backend.

### F-07.3 — Refresh token mengganti token tetapi tidak memperbarui authorization profile

**Risiko:** MEDIUM untuk stale navigation/action; backend tetap menggunakan data terkini.

- **Root cause:** `apiFetch.refreshAccessToken()` memperbarui access/refresh token dan mengembalikan access token saja (`apps/web/src/services/api.ts:14-39`). Ia tidak meminta `/auth/me` dan tidak mengirim event profile-updated. Backend refresh memang membangun token dengan role/permission terbaru, tetapi response tidak membawa profile (`apps/api/src/auth/auth.service.ts:888-1005`).
- **Perilaku:** jika role atau RolePermission berubah selama sesi, JWT baru berisi claims terkini dan backend juga membaca DB pada request berikutnya; `edw_user` tetap berisi role/permission dari login terakhir. Karena itu menu dan aksi dapat tetap lama setelah refresh berhasil.
- **Skenario:** permission dicabut, pengguna masih melihat tombol/menu dan menerima 403 saat aksi; role sekunder baru ditambahkan, fitur yang sudah diizinkan backend tidak muncul. Risiko meningkat untuk beberapa role karena seluruh kombinasi UI dihitung dari data lama.
- **Backend:** `JwtStrategy` (`apps/api/src/auth/strategies/jwt.strategy.ts:32-79`) dan `PermissionService.getUserPermissions()` (`apps/api/src/authorization/services/permission.service.ts:10-44,57-72`) membaca data aktual per request. Ini membatasi dampak pada UX selama semua endpoint relevan memiliki guard/policy yang benar.

### F-07.4 — DashboardLayout menyimpan salinan user yang tidak mengikuti prop baru

**Risiko:** LOW; kemungkinan perbedaan tampilan sidebar/content.

- **Root cause:** `currentUser` dibuat dengan `useState(user)` sekali (`DashboardLayout.tsx:68`). Navigation dan valid-menu calculation memakai prop `user` (`:52-58,103-111`), tetapi Sidebar dan sejumlah komponen menerima `currentUser` (`:164-176,191-225`). Perubahan prop berikutnya tidak otomatis memperbarui state lokal.
- **Perilaku/skenario:** jika parent berhasil memuat profile baru, sidebar dapat tetap memakai role/permission lama sementara `navigation` serta pemilihan page memakai prop baru. `onUserUpdate` dari UserProfile hanya memperbarui state lokal, bukan parent `App`/`edw_user` (`DashboardLayout.tsx:225-232`). Saat ini App tidak memperbarui user karena refresh, sehingga masalah utama berasal dari F-07.2/.3.
- **Multi-role dan F-05:** primary role dipakai untuk pemilihan konfigurasi workspace/default (`DashboardLayout.tsx:38-64`), sedangkan daftar navigation menghitung semua roles (`:52-58`). Ini bukan pembatas akses secara global; masalahnya dua salinan state dapat berbeda ketika profile berubah.
- **Backend:** tidak berubah; direct request tetap melewati guard/service.

### F-07.5 — Session expiry tidak seragam untuk client API

**Risiko:** LOW–MEDIUM untuk UX/session state.

- `apiFetch()` mencoba refresh pada 401 dan mengirim `edw:session-expired` bila refresh gagal atau retry tetap 401 (`apps/web/src/services/api.ts:54-88`). `App` mendengarkan event tersebut lalu membersihkan token dan profile dari sessionStorage (`apps/web/src/App.tsx:165-180`). Logout eksplisit juga selalu membersihkan state lokal walaupun request logout gagal (`App.tsx:447-472`).
- Sebagian API terlindungi memakai Axios/fetch langsung dan tidak melalui `apiFetch`, termasuk User Management (`user-management.service.ts:1-15,38-90`) dan UserProfile (`UserProfile.service.ts:1-20,60-64`). 401 dari pemanggil tersebut tidak mengirim event expiry; halaman dapat menampilkan error lokal sambil sessionStorage dan menu stale masih ada. Ini bukan akses API tanpa token; request tetap ditolak backend.
- **F-05/F-06:** tidak tampak guard backend dilonggarkan. `apiFetch` tidak refresh pada 403, yang tepat untuk denial permission. Navigation F-05 menggunakan effective profile saat ini tetapi belum mendapat profile terbaru; F-06 hanya mengubah route departments.

## Penilaian F-01 sampai F-06

- **F-01:** source `AuthModule` saat ini mendaftarkan JwtAuthGuard dan auth endpoints private memakai guard lokal. Tidak ada global JWT guard. Public login/refresh tetap public sesuai fungsi. Periksa ulang ini hanya konteks; tidak ada perubahan F-07 yang diperlukan di guard.
- **F-02:** tidak terkait sinkronisasi profile. Backend version/resource checks tetap authoritative.
- **F-03/F-04:** route policies tetap harus diverifikasi dengan mapping DB aktif sebagaimana status; stale profile tidak membuktikan mapping berubah.
- **F-05:** memperbaiki multi-role navigation pada render berdasarkan profile dan menu gating. Belum menyegarkan profile dari server setelah reload/refresh; User Management masih belum permission-aware pada nav/action.
- **F-06:** memisahkan department admin dan workflow options dan memperbaiki Department navigation. Tidak mengubah `/users/departments` yang masih role-only.
- F-07 tidak memerlukan perubahan `RolesGuard`, `PermissionsGuard`, auth JWT claims, permission catalog, atau baseline.

## Rekomendasi Implementasi Paling Aman

1. **F-07 department lookup:** pisahkan dua pemakai agar capability tidak dipukul rata. Pertahankan endpoint User Management untuk IT_SUPERADMIN dengan permission lookup yang sesuai (rekomendasi awal: `user.read`, yang sudah melindungi page/list dan ada di katalog). Tambahkan endpoint opsi upload department bagi IT_SUPERADMIN/DOCUMENT_CONTROL dengan `document.upload`, karena lookup dipakai untuk upload lintas department dan permission ini sudah ada. Keduanya hanya mengembalikan department aktif `id/code/name`; validasi authorization upload utama tetap di endpoint upload/service. Jangan menggunakan `approval.workflow.manage` atau menambah permission baru. Konfirmasi bahwa permission ini sesuai untuk lookup sebelum implementasi; mapping DB aktif tidak diketahui.
2. **Hydrate profile dari server:** pada bootstrap, jika token ada, jangan merender snapshot sebagai profile authoritative. Ambil `/auth/me` dengan helper yang mendukung refresh; set roles/permissions/profile dari response, simpan kembali, dan tampilkan loading state sampai hasilnya diketahui. Jika tidak ada token atau sesi tidak dapat dipulihkan, bersihkan snapshot dan tampilkan login.
3. **Segarkan profile setelah refresh:** setelah token berhasil diperbarui, muat `/auth/me` dan perbarui satu sumber state `dashboardUser`. Ini membuat role/permission baru atau yang dicabut tampil konsisten tanpa relogin, sambil backend tetap memutuskan akses setiap request. Hindari refresh loop: profile request menggunakan access token terbaru dan hanya satu refresh bersama.
4. **Satu sumber state di layout:** jadikan profile dari App/auth state satu-satunya sumber, atau sinkronkan `currentUser` dengan prop secara eksplisit. Navigation, sidebar, Overview, page controls, dan user action gates harus memakai roles dan effective permissions yang sama. Primary role boleh tetap menentukan default workspace saja.
5. **Permission UI per endpoint:** User Management menu perlu mensyaratkan `user.read` selain role IT; gate Add, Edit, role assignment, status, activation sesuai permission backend (`user.create`, `user.update`, `user.role.assign`, `user.status.manage`, `user.activation.manage`). Ini hanya visibility; tidak mengganti controller guards.
6. **Sesi berakhir konsisten:** gunakan shared API client pada request terlindungi agar 401/failed refresh membersihkan session dan state lewat satu mekanisme. Jangan anggap 403 sebagai expiry. Logout tetap membersihkan state lokal meskipun server logout tidak dapat dihubungi.

Urutan implementasi yang disarankan: (1) putuskan policy split F-07 dan tambah test endpoint, (2) profile bootstrap/refresh hydration dan state sinkron, (3) permission gating User Management dan normalisasi pemanggilan API 401. Hindari refactor auth global.

## Test yang Dibutuhkan

### Backend

- Anonymous `GET /users/departments` ditolak 401.
- User dengan role yang tidak diizinkan ditolak 403 walaupun mempunyai permission yang relevan.
- Endpoint admin department lookup menerima IT_SUPERADMIN hanya dengan permission terpilih; tanpa permission ditolak.
- Endpoint upload options menerima IT_SUPERADMIN/DOCUMENT_CONTROL dengan `document.upload`; tanpa permission/role ditolak.
- Multi-role pengguna mendapat union permission dari semua role, tetapi tetap harus cocok dengan allowlist role.
- Kedua lookup hanya mengembalikan department aktif `id/code/name`; body/query department buatan tidak memperluas scope.
- Request upload dokumen tanpa role/permission atau department access yang sesuai tetap ditolak oleh upload handler/service.

### Frontend/session

- Startup dengan profile cache + token valid memuat `/auth/me` dan mengoreksi role/permission lama sebelum menampilkan navigation final.
- Snapshot `edw_user` tanpa token, tanpa array roles, atau dengan shape tidak valid tidak menyebabkan dashboard tampil/crash.
- Startup dengan access token expired tetapi refresh valid berhasil refresh, mengambil profile terkini, dan memperbarui role serta permissions.
- Refresh gagal/refresh token revoked membersihkan token, `edw_user`, dashboard dan menampilkan login; logout eksplisit membersihkan state walau API gagal.
- Perubahan permission saat sesi aktif: fitur dicabut hilang dari sidebar/aksi setelah profile revalidation; backend tetap menolak request sebelum profile UI berubah.
- Perubahan role sekunder: navigation yang diizinkan role sekunder muncul setelah hydration; fitur tetap memerlukan permission.
- `DashboardLayout` saat prop profile berubah memakai profile yang sama pada sidebar, navigation, Overview, dan halaman.
- User Management menu/action di-gate dengan permission yang cocok; request langsung tetap dites 403 oleh backend.
- Protected API 401 melalui Axios/fetch helper memicu flow expiry; 403 tidak menghapus sesi.

## Batas Audit

Audit ini read-only terhadap source dan laporan. Tidak ada request runtime, test, build, query database, seed, reconcile, migration, konfigurasi, atau source aplikasi yang dijalankan/diubah. Permission mapping database aktif dan kondisi sesi/deployment aktual tidak diperiksa. F-08 tidak dikerjakan. Persetujuan kebijakan capability lookup F-07 diperlukan sebelum implementasi.
