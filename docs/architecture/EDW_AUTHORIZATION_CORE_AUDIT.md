# EDW Authorization Core — Deep Technical Audit

**Jenis:** audit source statis, tanpa perubahan kode/database.  
**Baseline yang diperiksa:** `apps/api/prisma/rbac-baseline.ts` dan `docs/architecture/EDW_AUTHORIZATION_POLICY_MATRIX.md`; kedua file bukan bukti mapping aktif database.  
**Batas kepastian:** tidak ada query ke database. Risiko konfigurasi runtime dan jumlah administrator aktif belum dapat dipastikan.

## 1. Executive Summary

Authorization EDW saat ini memakai kombinasi permission yang dibaca dari relasi database, JWT authentication, hardcoded role decorators, hardcoded role checks di service, dan pemeriksaan resource. PermissionService sendiri tidak menggunakan baseline source: ia mengambil permission melalui `UserRole → Role → RolePermission → Permission`, menggabungkan seluruh role, menghapus duplikasi, lalu permission guard mensyaratkan semua kode yang diminta.

Ada temuan **CRITICAL**: `GET /api/dashboard/overview` mendeklarasikan JWT dan role guard, tetapi `DashboardModule` tidak mendaftarkan keduanya. Nest core versi terpasang hanya mencari guard pada provider module controller dan membuang guard yang tidak ditemukan. Tidak ada global JWT guard. Karena handler/service tidak memeriksa user, endpoint berpotensi mengembalikan jumlah user, registrasi pending, dan aktivitas audit termasuk nama/email actor tanpa autentikasi.

Temuan **HIGH** lain: tidak ada anti-lockout pada penggantian `RolePermission`. Endpoint memberi IT_SUPERADMIN berpermission `role.permission.assign` hak mengganti mapping role mana pun, termasuk role system yang dipakai dirinya; daftar kosong sah dan menghapus seluruh mapping. Pengamanan User Management mencegah perubahan role/status untuk akun IT_SUPERADMIN, tetapi tidak menjaga permission kritis atau memastikan administrator aktif tersisa.

Area refactoring terbesar ialah menghapus role name sebagai **feature authorization** tanpa menghapus policy resource: kepemilikan/department/share dokumen, assignment approver, workflow state dan working-copy owner tetap diperlukan. Frontend belum mengikuti pola permission konsisten; user/permission yang tersimpan di sessionStorage dapat stale setelah mapping berubah, dan menu menggunakan satu primary role.

### Temuan prioritas

| ID | Risiko | Ringkasan |
|---|---|---|
| F-01 | CRITICAL | Guard `DashboardController` tidak terdaftar di `DashboardModule`; handler overview berpotensi terbuka. |
| F-02 | HIGH | Anti-lockout tidak ada pada penggantian permission role; administrator dapat mencabut kemampuan administrasi dirinya/semua admin. |
| F-03 | HIGH | Guard tanpa metadata fail-open; role/permission metadata dapat hilang tanpa penolakan. |
| F-04 | HIGH | `AuditModule` tidak mendaftarkan JWT/Roles guard; `PermissionsGuard` menemukan request tanpa user, sehingga audit route berpotensi selalu 403. |
| F-05 | MEDIUM | `RolesGuard` tidak terdaftar di `ApprovalsModule`; `@RequireRoles` submit tidak dijalankan sebagai guard, meski service mengulang check Department Head. |
| F-06 | MEDIUM | Hardcoded role checks masih menjadi feature gate dan menghalangi permission-based policy yang dinamis. |
| F-07 | MEDIUM | Frontend menyimpan snapshot permission/user di sessionStorage; tidak disegarkan oleh token refresh dan menu memakai primary role. |
| F-08 | MEDIUM | Role Permission DTO membatasi 84 ID sedangkan source catalog berisi 90 permission. |
| F-09 | MEDIUM | Test suite yang ditemukan tidak memiliki tes permission/roles/anti-lockout. |
| F-10 | LOW | Baseline reconciliation `--apply` bersifat additive; ia dapat memasang ulang permission baseline yang sengaja dicabut. |

## 2. Current Authorization Architecture

### Komponen

| Bagian | Tanggung jawab saat ini | Bukti |
|---|---|---|
| `JwtAuthGuard` | Passport JWT, lalu membatasi user `mustChangePassword` ke endpoint ganti password. | `apps/api/src/auth/guards/jwt-auth.guard.ts:16-43` |
| `JwtStrategy` | Validasi payload subject; reload user aktif beserta role dan permission dari Prisma. | `apps/api/src/auth/strategies/jwt.strategy.ts:28-68` |
| `RolesGuard` | Memeriksa `request.user.roles` terhadap metadata role. | `apps/api/src/auth/guards/roles.guard.ts:20-54` |
| `PermissionService` | Query permission melalui relasi role database; `hasAll`/`hasAny` memeriksa set hasil. | `apps/api/src/authorization/services/permission.service.ts:13-89` |
| `PermissionsGuard` | Membaca metadata permission lalu memanggil `hasAllPermissions`. | `apps/api/src/auth/guards/permissions.guard.ts:24-61` |
| Module wiring | Guard harus menjadi provider module pemilik controller. Tidak ada global JWT/role/permission guard. | `apps/api/src/app.module.ts:74-80`; perbandingan module di F-01/F-04/F-05 |
| Schema | Many-to-many user-role serta role-permission; composite keys mencegah mapping duplikat. | `apps/api/prisma/schema.prisma:121-147,178-225` |

Global `APP_GUARD` hanya `ThrottlerGuard` (rate limit), bukan guard authorization (`app.module.ts:74-80`). Controller/route harus mendaftarkan guard sendiri. Guard provider lokal tersedia pada AccessControl, Users, Registration, Departments, Document Types, dan Auth modules; terdapat pengecualian Dashboard, Audit, dan Approvals yang dijelaskan di temuan.

## 3. Permission Resolution Flow

```mermaid
sequenceDiagram
    participant C as Client
    participant J as JwtAuthGuard / Passport
    participant S as JwtStrategy
    participant DB as PostgreSQL / Prisma
    participant R as RolesGuard
    participant P as PermissionsGuard
    participant PS as PermissionService
    participant H as Controller / Service

    C->>J: Bearer access token
    J->>S: validasi JWT (issuer, audience, expiry)
    S->>DB: find user aktif + UserRole/Role/RolePermission/Permission
    DB-->>S: roles dan permission saat ini
    S-->>J: request.user {id,email,roles,permissions}
    J-->>R: lanjut jika guard terdaftar
    R->>R: OR atas metadata role
    R-->>P: allow / 403
    P->>P: resolve metadata permission; tanpa metadata saat ini allow
    P->>PS: hasAllPermissions(user.id, required)
    PS->>DB: query permission melalui seluruh role user
    DB-->>PS: kode permission
    PS-->>P: AND atas permission wajib
    P-->>H: allow / 403
    H->>H: feature service dan resource-level checks
```

- Relasi query `PermissionService.getUserPermissions()` berawal dari semua `userRole` user; hasil flat-map seluruh permission, `Set` menghilangkan duplikasi dan hasil diurutkan (`permission.service.ts:13-44`). User tanpa role menghasilkan array kosong; permission wajib apa pun gagal. `hasAllPermissions([])` sendiri bernilai true (`:59-73`), dan guard juga melewati metadata kosong.
- User nonaktif ditolak `UnauthorizedException` oleh `JwtStrategy.validate()` sebelum authz guards (`jwt.strategy.ts:28-54`). `JwtAuthGuard` juga menghasilkan 401 Passport untuk JWT invalid/expired; Roles/Permissions guard normalnya menghasilkan 403. Forced password change memakai 403 terstruktur (`jwt-auth.guard.ts:22-43`).
- JWT yang dibuat login/refresh berisi `roles` dan `permissions` (`auth.service.ts:37-109,966-998`), tetapi `JwtStrategy` hanya memakai `sub` untuk reload DB; klaim authorization tersebut tidak dipakai guard. Roles request berikutnya dimuat ulang dari DB; PermissionsGuard juga melakukan query lagi. Tidak ada cache/invalidation permission di `PermissionService`.
- Maka perubahan RolePermission setelah transaksi commit berlaku pada request berikutnya, selama strategi/guard dijalankan dan pembacaan melihat DB aktif. Ada dua query authorization per request (JWT strategy memuat graph; PermissionsGuard query lagi), dan kemungkinan race kecil jika mapping berubah di antara dua pembacaan. Kegagalan Prisma tidak ditangkap; exception menghentikan handler (fail-closed), namun dapat tampil sebagai 500, bukan error authorization terkontrol.
- Ini tidak berarti frontend terkini: objek user/permission di sessionStorage tidak otomatis diperbarui ketika RolePermission berubah (lihat §8).

## 4. Authentication dan Guard Analysis

### Urutan dan cakupan

`@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)` menuliskan JWT guard lebih dulu. Pada module yang mendaftarkan ketiga provider, validasi JWT mengisi `request.user` sebelum RolesGuard dan PermissionsGuard. Namun metadata guard saja tidak cukup: Nest Core terpasang `@nestjs/core@12.5.0` mengambil guard dari `moduleContext.injectables` dan memfilter instance yang tidak ditemukan (`node_modules/.pnpm/@nestjs+core@12.5.0_@nestjs_0b35c90636b0028db2c817b98fdf6ae8/node_modules/@nestjs/core/guards/guards-context-creator.js:26-46,49-56`). Karena itu missing provider dapat membuat decorator guard tidak berjalan.

| Controller/module | Guard metadata | Provider aktual pada module | Efek source |
|---|---|---|---|
| Dashboard | JWT + Roles (`dashboard.controller.ts:16-17`) | `DashboardModule` hanya `DashboardService` (`dashboard.module.ts:9-20`) | Keduanya tidak ter-resolve; F-01. |
| Audit | JWT + Roles + Permissions (`audit.controller.ts:20-22`) | Hanya `PermissionsGuard` (`audit.module.ts:8,18-20`) | JWT/Roles tidak ter-resolve; permission guard melihat user kosong dan melempar 403; F-04. |
| Approvals | JWT + Roles + Permissions (`approvals.controller.ts:31-32`) | JWT + Permissions; Roles tidak ada (`approvals.module.ts:10-16`) | `@RequireRoles` tidak ditegakkan guard; `submitApproval()` masih memeriksa role service; F-05. |
| Access Control, Users, Departments, Document Types, Registration | JWT + Roles + Permissions | Ketiga guard disediakan module lokal masing-masing | Guard terdaftar; tetap ada permission/role gaps route di §11. |
| Documents | JWT + Permissions | Guard tersebut disediakan `DocumentsModule`; tidak ada RolesGuard pada controller | Roles feature gates sebagian berada di service dan resource filters. |

`AuthModule` menyediakan guards untuk AuthController, tetapi tidak mengekspornya. Nest module-scoped resolution membuat provider AuthModule tidak otomatis memenuhi module controller lain. Tidak ada global authorization provider di `AppModule`.

### Route tanpa guard

`GET /api/` (health/hello), pendaftaran publik, login, refresh, reset/activation challenges dan sejumlah verify routes memang tidak memakai JWT; ini alur publik. Profile dan phone self-service memakai JWT serta mengambil target user dari `@CurrentUser`. `POST /api/registration` publik membuat request, bukan provisioning langsung. `/uploads` dipasang sebagai static middleware di `main.ts:8-12`; path itu perlu tetap dibatasi ke aset yang memang publik. Endpoint lain tanpa auth harus ditinjau sebagai kebijakan eksplisit, bukan dianggap aman oleh nama handler.

### Respons dan failure

JWT invalid/expired atau akun tidak aktif → 401; role/permission/resource denial umumnya → 403 atau 404 sesuai service. Missing permission metadata bukan error: guard mengembalikan `true` (`roles.guard.ts:21-29`, `permissions.guard.ts:24-35`). Query DB gagal tidak membuka akses tetapi bisa menghasilkan 500. Ada ketidakkonsistenan respons: forced password change memiliki object `code`, sementara denial umum memakai pesan string.

## 5. Decorator dan Metadata Analysis

- `RequirePermissions(...codes)` dan `RequireRoles(...codes)` hanya `SetMetadata` (`apps/api/src/auth/decorators/permissions.decorator.ts:1-7`; `roles.decorator.ts:1-7`); keduanya tidak memasang guard.
- `getAllAndOverride([handler,class])` membuat metadata method menggantikan metadata class untuk key yang sama, bukan merge. Jika class meminta permission/role lalu method mendeklarasikan subset, subset itulah yang diperiksa. Ada contoh role override di `DepartmentsController` class default IT, method GET list IT/DC (`departments.controller.ts:38-55`). Semantik ini harus punya test eksplisit.
- `PermissionsGuard` memanggil `hasAllPermissions`; beberapa permission di satu decorator berarti AND. `RolesGuard` memakai `.some()`; beberapa role berarti OR (`roles.guard.ts:41-43`).
- Guard tanpa metadata otomatis pass. Jadi memasang `PermissionsGuard` pada class tidak mewajibkan setiap endpoint punya decorator. Ini relevan pada endpoint monitoring dan memudahkan endpoint baru lolos tanpa permission.
- RolesGuard adalah hambatan RBAC dinamis walau permission tersedia. Banyak endpoint mengharuskan literal `IT_SUPERADMIN`, `DOCUMENT_CONTROL`, atau `DEPARTMENT_HEAD` sekaligus permission; menambah permission pada custom role belum cukup. Jangan menghapus guard secara global sebelum semua route dan service role feature gate dimigrasikan.
- Tidak ditemukan bypass khusus di PermissionService/PermissionsGuard untuk IT_SUPERADMIN. Akses superadmin datang dari permission DB dan, pada berbagai endpoint, role literals yang terpisah.

## 6. Role Management Security Analysis

- AccessControl controller memasang tiga guard pada class. Create role butuh IT_SUPERADMIN + `role.create`; list role memakai IT/DC + `approval.workflow.manage`; katalog permission memakai IT + `permission.read`; baca mapping memakai IT + `role.read`; assign mapping memakai IT + `role.permission.assign`; delete/update memakai IT + `role.delete`/`role.update` (`access-control.controller.ts:30-135`). `GET /roles` memakai permission yang semantik tidak sesuai; F-06.
- `createRole()` membuat custom role `isSystem:false`, memvalidasi code unik (`access-control.service.ts:216-278`). `assignRolePermissions()` validasi role, deduplicate IDs, dan memastikan semua permission ID ditemukan (`:122-164`). DB FK juga mencegah permissionId yatim.
- Penggantian seluruh mapping berjalan dalam satu transaction: deleteMany role lalu createMany pilihan, dan role diperiksa ulang ada (`access-control.service.ts:166-197`). Empty array valid, sehingga ini adalah operasi penghapusan semua permission. Pemeriksaan actor/permission endpoint dilakukan sebelum service; service tidak memeriksa apakah actor akan tetap memiliki admin capability setelah transaksi.
- Semua role, termasuk `isSystem:true`, dapat menerima mapping baru melalui metode tersebut; tidak ada block `isSystem` di fungsi. UI PermissionMatrix menampilkan tombol “Manage Permissions” untuk setiap role dan PUT mapping (`apps/web/src/components/dashboard/role-management/RolesManagement.tsx:315+`; `PermissionMatrix.tsx:50-105,149-178`).
- System role identity tidak dapat dihapus atau metadata-update melalui Custom Role Management: delete menolak `isSystem`, role terpakai, atau workflow references (`access-control.service.ts:280-390`); update menolak `isSystem` (`:405-425`). UI juga menolak edit/delete system role, sementara mapping permission tetap dapat diedit. Jadi “dapat dikelola” saat ini berarti permission mapping, bukan nama/code/delete.
- `AssignRolePermissionsDto` memvalidasi UUIDv4, array unique, max size **84** (`access-control/dto/assign-role-permissions.dto.ts:8-13`); source catalog saat ini berisi **90** permission (`prisma/rbac-baseline.ts:8-406`). UI dapat memilih seluruh permission, tetapi request dengan lebih dari 84 akan ditolak oleh global ValidationPipe (`main.ts:27-34`); F-08.
- Audit event `ROLE_PERMISSIONS_UPDATED` dicatat setelah transaksi permission commit (`access-control.service.ts:194-211`). Jika audit log gagal, data sudah berubah sementara response dapat error; perubahan tidak satu transaksi dengan log. Ini mengurangi kepastian audit, bukan authorization bypass.
- System role mapping runtime, jumlah user IT, dan siapa memiliki permission admin tidak bisa disimpulkan dari source baseline.

## 7. Anti-Lockout Analysis

### Proteksi yang ada

`UsersService.updateRoles()` menolak mengubah role user yang sudah `IT_SUPERADMIN` dan mengeluarkan code itu dari role yang dapat diberikan (`apps/api/src/users/users.service.ts:389-430`). `updateStatus()` juga menolak perubahan status account IT_SUPERADMIN (`:486-505`); service mencegah actor menonaktifkan dirinya (`:480-485`). `AccessControlService.deleteRole()` melarang hapus system roles. Ini mengurangi risiko penghapusan/penonaktifan admin melalui UI user/role management.

### Yang tidak dilindungi

`PUT /api/access-control/roles/:roleId/permissions` dapat menarget role system yang sedang memberi akses actor. Guard mengecek permission sebelum perubahan; service lalu dapat mencabut `role.permission.assign`, `role.read`, `role.create`, dan permission lain dari role itu tanpa menghitung apakah masih ada user aktif yang dapat mengelola access control. Tidak ada invariant minimal administrator aktif dan tidak ada pemeriksaan “actor masih dapat mengelola role setelah update”. Semua user IT yang bergantung pada mapping role itu dapat terkunci dari Role Management. `deleteRole()` tidak membantu karena role system memang tidak dapat dihapus. Ini **HIGH, F-02**.

Tindakan pada mapping role memiliki cakupan blast radius: satu IT actor dapat menimpa mapping role system yang dipakai banyak user; `userCount` tidak digunakan untuk mencegah pencabutan capability. Sebaliknya, User Management melindungi IT role membership, jadi pemulihan admin lewat UI juga dibatasi. Tanpa DB/runtime inventory tidak diketahui apakah sistem saat ini memiliki satu atau beberapa admin aktif.

Rekomendasi anti-lockout tanpa bypass nama role: pada transaksi perubahan mapping, hitung projected effective permissions semua user aktif setelah perubahan (union semua role), dan tolak bila tidak ada lagi principal aktif yang mempunyai bundle permission administrasi yang ditetapkan; bila actor terdampak, pastikan actor tetap memiliki capability atau alihkan proses ke admin aktif lain. Invariant harus diserialisasi/di-lock agar dua perubahan concurrent tidak sama-sama lolos berdasarkan snapshot lama. Ini bukan superadmin allow-bypass: aturan ditentukan oleh permission capability, berlaku ke system maupun custom role, dan menghasilkan audit record. Tetapkan prosedur break-glass operasional terpisah jika tidak ada principal yang tersisa.

## 8. Frontend Authorization Analysis

### Sumber identitas dan permission di browser

`apps/web/src/App.tsx:104-119` memuat objek `edw_user` dari `sessionStorage` saat aplikasi mulai. Pada login normal, frontend menyimpan access/refresh token dan user, lalu mengambil `/auth/me` (`:220-252`). Alur forced password change memiliki fallback permissions kosong (`:230-238`), kemudian login ulang dan memuat profil (`:328-366`). Token dan profil dapat dibaca JavaScript karena disimpan di `sessionStorage`; ini menambah dampak XSS, walaupun tidak menggantikan server-side authorization.

`apps/web/src/services/api.ts:15-37,50-84` mencoba refresh dan mengulang request ketika menerima 401. Setelah refresh sukses, ia mengganti token tetapi tidak memperbarui objek `edw_user` dari `/auth/me`. Backend tetap menghitung authorization dari DB pada request baru, tetapi tampilan frontend dapat memakai role/permission lama sampai profil dimuat ulang atau sesi dibuat ulang.

### Navigasi dan feature checks

`apps/web/src/components/dashboard/DashboardLayout.tsx:30-53` memilih satu primary role dengan prioritas tetap. Menu dibangun dari `allowedRoles` di `apps/web/src/config/dashboard.navigation.ts:27-189`; ini berbeda dari backend yang menggabungkan permission seluruh role. Pengguna multi-role dapat memiliki hak API yang tidak tercermin dalam navigasi. Menu visibility hanya UX; endpoint wajib menjadi enforcement authority.

Frontend tidak memiliki satu authorization helper/context yang konsisten. Sejumlah halaman/aksi memeriksa `permissions.includes(...)`, sementara beberapa memakai role string secara langsung (contoh komponen document workspace, Version Management dan Document Comparison). Ada potensi drift antara check yang tersebar, menu yang berbasis role, dan API yang berbasis permission ditambah service checks. `AccessControl` reload daftar role setelah perubahan mapping, tetapi tidak memuat ulang `/auth/me` untuk memperbarui snapshot permission user (`apps/web/src/components/dashboard/role-management/RolesManagement.tsx:315` dan `PermissionMatrix.tsx:149-178`). Ini terutama berdampak pada visibilitas/availability aksi UI; backend tetap harus menolak akses yang tidak sah.

Temuan ini dirangkum sebagai **MEDIUM, F-07**. Rekomendasi: sentralisasikan permission checks di frontend untuk konsistensi UX, gunakan `/auth/me` sebagai snapshot yang dapat di-refresh setelah perubahan akses, dan tetap anggap server sebagai enforcement. Pertimbangkan cookie HttpOnly/SameSite dalam desain sesi bila sesuai arsitektur deployment.

## 9. Feature Authorization vs Resource Authorization

### Feature/action authorization

Feature authorization menentukan apakah actor boleh memanggil kapabilitas seperti membaca riwayat versi, mengelola role, melihat monitoring, atau submit approval. Saat ini campuran decorator `RequirePermissions`, `RequireRoles`, dan role checks dalam service. Contoh:

- `DocumentsService.assertCanCompareDocuments()` (`apps/api/src/documents/documents.service.ts:4161-4183`) mengizinkan IT_SUPERADMIN, DOCUMENT_CONTROL, DEPARTMENT_HEAD dan dipanggil oleh listing/version management/comparison (`:4186+`, `:4259-4262`, `:4325-4328`, `:4362-4369`). Ini feature gate hardcoded di service; endpoint tetap perlu `document.version.read` dan pemeriksaan resource.
- `DocumentsService.assertManagementMonitoringAccess()` (`:3118-3148`) membatasi MANAGEMENT dan dipakai endpoint monitoring (`:3152`, `:3224`, `:3282`).
- `ApprovalsService.submitApproval()` memiliki pemeriksaan DEPARTMENT_HEAD (`apps/api/src/approvals/approvals.service.ts:1638-1660`), selain role metadata controller.
- `AccessControlController.getOrganizationalInsights()` memakai role check tersendiri (`apps/api/src/access-control/access-control.controller.ts:35-52`).
- Beberapa operasi dokumen memeriksa role DOCUMENT_CONTROL secara langsung, termasuk obsolete actions (`apps/api/src/documents/documents.service.ts:4489-4515`, `:4619-4650`).

Contoh route metadata juga hardcoded: Dashboard IT_SUPERADMIN (`apps/api/src/dashboard/dashboard.controller.ts:15-24`), Audit IT_SUPERADMIN/DOCUMENT_CONTROL (`apps/api/src/audit/audit.controller.ts:20-52`), serta controller access-control. `@RequireRoles` saat ini beroperasi OR, sementara role array method dapat mengganti metadata class.

### Resource-level authorization yang harus dipertahankan

`DocumentsService.assertCanAccessDocument()` (`apps/api/src/documents/documents.service.ts:3839-3907`) menggabungkan owner/personal scope, department scope, enterprise role scope, global sharing, direct active share, dan status dokumen. `assertCanManageDocumentShares()` (`:3475-3531`) membedakan owner USER dari actor enterprise IT/DC. Role enterprise adalah kandidat feature/scope policy yang perlu diformalkan; owner, department, share aktif dan status adalah keputusan resource yang harus tetap dievaluasi.

Approval inbox/aksi memvalidasi current pending step, approver role, assigned user, department, serta status workflow/document (`apps/api/src/approvals/approvals.service.ts:939-1135`, khususnya `:1087-1125`). Review request menentukan cakupan berdasarkan role/departemen (`:1217-1242`). Working copies terkait creator/owner, lock token, expiry dan status (`apps/api/prisma/schema.prisma:363-439` serta service terkait). Pemeriksaan ini bukan pengganti permission fitur; keduanya harus lulus.

Target desain: controller/guard memeriksa permission aksi; service policy menerima actor dan resource, lalu memeriksa ownership, department, sharing, assignment dan lifecycle. Jangan mengubah approver assignment dinamis menjadi role code tetap jika penugasan role merupakan bagian dari workflow bisnis.

## 10. Testing Coverage

Static inventory `rg --files apps/api` menemukan hanya `apps/api/src/app.controller.spec.ts` dan `apps/api/test/app.e2e-spec.ts`; keduanya menguji root hello endpoint. Tidak ditemukan test khusus PermissionService, PermissionsGuard, RolesGuard, AccessControl mapping, anti-lockout, resource scope, atau auth flow. Ketiadaan test adalah **MEDIUM, F-09** karena regresi authorization tidak terdeteksi oleh suite saat ini.

Test yang perlu ditambahkan sebelum refactor:

1. Permission union dan dedupe untuk user multi-role; satu permission dari tiap role tetap efektif.
2. `hasAllPermissions` AND, `hasAnyPermission` OR, permission kosong, user tanpa role, user inactive, permission hilang/dicabut.
3. RolesGuard OR semantics serta method metadata override class metadata; tidak ada metadata saat ini berarti allow, yang perlu dibuat eksplisit dalam test dan ditinjau dalam target default-deny.
4. Request anonim terhadap Dashboard harus ditolak; Audit request valid harus dapat melewati guard setelah wiring diperbaiki.
5. Role mapping yang menghilangkan hak administrasi terakhir harus ditolak secara atomik; actor atau admin aktif lain tetap dapat melakukan recovery.
6. Endpoint permission yang benar tetapi dokumen di luar ownership/department/share tetap ditolak; approval oleh user non-assignee tetap ditolak.
7. Provider guard setiap module/controller ter-resolve dalam Nest testing module, tidak silently skipped.

Test tidak dijalankan pada audit ini.

## 11. Critical Findings

### F-01 — CRITICAL: Dashboard guard tidak terdaftar di module dan dilewati Nest

- **Kondisi saat ini:** controller mendeklarasikan `JwtAuthGuard` dan `RolesGuard`, tetapi module tidak menyediakan keduanya; `AppModule` hanya memasang global `ThrottlerGuard`. Pada versi Nest core yang terpasang, resolver mencari guard di injectables module controller dan membuang instance guard yang tidak ditemukan. Akibatnya route Dashboard berjalan tanpa autentikasi/role enforcement.
- **Bukti:** `apps/api/src/dashboard/dashboard.controller.ts:15-24`; `apps/api/src/dashboard/dashboard.module.ts:9-20`; `apps/api/src/app.module.ts:74-80`; perilaku resolver `node_modules/.pnpm/@nestjs+core@12.5.0_@nestjs_0b35c90636b0028db2c817b98fdf6ae8/node_modules/@nestjs/core/guards/guards-context-creator.js:26-56` dan filter guard yang tidak valid di file context creator terkait.
- **Dampak:** GET overview mengembalikan hitungan user/registrasi/departemen dan delapan audit activities termasuk identitas actor; informasi internal terpapar tanpa login.
- **Rekomendasi:** perbaiki wiring dengan module guard bersama yang diekspor atau registrasi eksplisit lokal; pilih satu pola konsisten. Uji anonymous request menghasilkan 401/403 dan role yang tidak diizinkan ditolak.
- **Dependensi:** keputusan apakah guards disediakan per module atau melalui global policy; global auth hanya aman setelah daftar endpoint publik dinyatakan eksplisit.

### F-02 — HIGH: perubahan mapping dapat mengunci seluruh administrator

- **Kondisi saat ini:** endpoint `PUT /api/access-control/roles/:roleId/permissions` dapat mengosongkan atau mengurangi mapping role system. Service memvalidasi permission IDs, kemudian menghapus seluruh links dan membuat pilihan baru; tidak memeriksa dampaknya ke user aktif atau capability admin terakhir.
- **Bukti:** `apps/api/src/access-control/access-control.controller.ts:100-115`; `apps/api/src/access-control/access-control.service.ts:122-211` (replace-all transaction, daftar kosong valid); perlindungan membership/status user `apps/api/src/users/users.service.ts:389-430,480-505`; system role deletion protection `apps/api/src/access-control/access-control.service.ts:280-390`.
- **Dampak:** actor dapat mencabut permission pengelolaan dari role yang dipakai semua admin. User Management tidak dapat mengembalikan IT membership dan system role tidak dapat dihapus; pemulihan mungkin memerlukan operator/database. Jumlah admin aktif aktual tidak diketahui tanpa query DB.
- **Rekomendasi:** sebelum commit hitung projected permission set seluruh user aktif; tolak transaksi bila tidak ada lagi principal dengan capability bundle administrasi yang disepakati. Terapkan locking/serialisasi agar perubahan bersamaan tidak melewati invariant. Aturan berbasis capability, bukan bypass role name; audit penolakan dan sediakan prosedur break-glass.
- **Dependensi:** definisi bundle minimum admin dan kebutuhan operasional multi-admin.

### F-03 — HIGH: guard tanpa metadata mengizinkan request

- **Kondisi saat ini:** `RolesGuard` mengembalikan true saat tidak ada role metadata; `PermissionsGuard` mengembalikan true saat metadata permission tidak ada/kosong. Decorator hanya menulis metadata, tidak memasang guard. Dengan tidak adanya global auth guard, proteksi bergantung pada kombinasi lokal controller/module.
- **Bukti:** `apps/api/src/auth/guards/roles.guard.ts:21-29`; `apps/api/src/auth/guards/permissions.guard.ts:24-35`; decorator `apps/api/src/auth/decorators/roles.decorator.ts:1-7` dan `permissions.decorator.ts:1-7`; `apps/api/src/app.module.ts:74-80`.
- **Dampak:** endpoint yang lupa decorator dapat tetap lolos jika guard tersedia, dan endpoint tanpa guard tidak terlindungi. Enumerasi route publik vs privat bersifat implicit, menyulitkan review dan membuka regresi.
- **Rekomendasi:** dokumentasikan seluruh route publik dengan marker eksplisit; setelah inventarisasi dan migrasi, terapkan default-deny pada API privat serta test metadata/route. Jangan mengaktifkan default-deny sebelum route publik diberi marker.
- **Dependensi:** inventory route lengkap dan migrasi seluruh controller.

### F-04 — HIGH: Audit module tidak menyediakan JWT/role guards

- **Kondisi saat ini:** `AuditController` memasang tiga guard, tetapi `AuditModule` hanya menyediakan `PermissionsGuard`. Tidak ada global JWT/role guard. Resolver Nest melewati guard yang tak terdaftar; permission guard yang tersisa tidak menemukan `request.user` lalu melempar Forbidden.
- **Bukti:** `apps/api/src/audit/audit.controller.ts:20-52`; `apps/api/src/audit/audit.module.ts:8,18-20`; `PermissionsGuard` no-user behavior `apps/api/src/auth/guards/permissions.guard.ts:39-44`; resolver Nest pada F-01.
- **Dampak:** endpoint audit valid kemungkinan selalu 403; ini functional availability bug dan berpotensi mendorong workaround yang melemahkan kontrol.
- **Rekomendasi:** wiring JWT/role guard secara konsisten, lalu test anonymous ditolak dan authorized principal dengan permission yang tepat berhasil.
- **Dependensi:** pola guard module bersama yang dipilih untuk F-01.

### F-05 — MEDIUM: Approval role guard metadata tidak efektif karena provider hilang

- **Kondisi saat ini:** Approval controller memasang JWT, role dan permission guards; module menyediakan JWT dan permission guard tetapi tidak RolesGuard. RolesGuard karenanya diabaikan. `submitApproval` masih memiliki check DEPARTMENT_HEAD di service, sehingga ada proteksi runtime khusus pada operasi tersebut, tetapi route metadata tidak bekerja dan policy terduplikasi.
- **Bukti:** `apps/api/src/approvals/approvals.controller.ts:31-32,191-193`; `apps/api/src/approvals/approvals.module.ts:10-16`; `apps/api/src/approvals/approvals.service.ts:1638-1660`.
- **Dampak:** kebijakan akses bergantung pada check service tertentu; perubahan endpoint lain dapat membuka role-only path yang diasumsikan terjaga oleh decorator.
- **Rekomendasi:** selesaikan guard wiring; pindahkan feature policy ke permission yang tepat. Pertahankan pemeriksaan penugasan approver, department, ownership dan workflow state sebagai resource/business policy.
- **Dependensi:** inventaris permission untuk setiap operasi approval dan F-01 pola guard.

### F-06 — MEDIUM: role name digunakan sebagai feature permission di beberapa lapisan

- **Kondisi saat ini:** `RequireRoles` dan pengecekan string role di service/controller mengendalikan Dashboard, Audit, monitoring, version compare, approval submit, organizational insights dan operasi document control. Di sisi lain, PermissionsGuard/PermissionService sudah tersedia. Ada dua sumber kebijakan dan service checks yang mengulang/membatasi decorator.
- **Bukti contoh:** F-05; `documents.service.ts:3118-3148,4161-4183,4489-4515,4619-4650`; `access-control.controller.ts:35-52`; `audit.controller.ts:20-52`; `dashboard.controller.ts:15-24`.
- **Dampak:** role baru dengan permission yang sesuai tetap ditolak service, perubahan role membutuhkan perubahan kode, serta frontend/API dapat tidak sejalan. Risiko tidak seragam: role checks yang mengikat approver atau enterprise scope juga memiliki dimensi resource/business.
- **Rekomendasi:** migrasikan feature/action gate ke permission catalog; tetapkan resource scopes eksplisit dan jangan menghapus ownership, department, sharing, assignment atau lifecycle validation. Ubah satu feature sekaligus dengan test API dan resource.
- **Dependensi:** target permission catalog dan matriks route/aksi yang sudah diaudit; jangan melakukan penggantian massal sebelum resource policy terpisah.

### F-07 — MEDIUM: authorization UI memakai snapshot dan model role yang berbeda dari backend

- **Kondisi saat ini:** navigasi memilih satu primary role dan `allowedRoles`, sedangkan backend menggabungkan permission seluruh role. Token refresh tidak me-refresh `/auth/me`; komponen manajemen role juga tidak memperbarui user snapshot setelah mapping berubah.
- **Bukti:** `App.tsx:104-119,220-252`; `services/api.ts:15-37,50-84`; `DashboardLayout.tsx:30-53`; `dashboard.navigation.ts:27-189`; `RolesManagement.tsx:315`.
- **Dampak:** menu/action dapat hilang atau tetap terlihat secara stale; pengguna multi-role melihat UI yang berbeda dari API. Ini bukan server bypass, tetapi menurunkan kejelasan dan keandalan UX authorization.
- **Rekomendasi:** satukan UI check berbasis permission, refresh profile setelah perubahan/refresh yang memengaruhi user, dan pertahankan backend sebagai otoritas.
- **Dependensi:** definisi permission per menu/action dan endpoint profile stabil.

### F-08 — MEDIUM: DTO membatasi mapping di bawah jumlah katalog permission

- **Kondisi saat ini:** permission catalog memiliki 90 permission source baseline, sedangkan `AssignRolePermissionsDto` menerima maksimum 84 IDs. Pengguna tidak dapat menyimpan mapping dengan lebih dari 84 permission meskipun UI menampilkan katalog.
- **Bukti:** `apps/api/prisma/rbac-baseline.ts:8-406` (90 entri); `apps/api/src/access-control/dto/assign-role-permissions.dto.ts:8-13` (`ArrayMaxSize(84)`).
- **Dampak:** operasi replace-all gagal validasi untuk mapping luas, menyebabkan konfigurasi tidak dapat direpresentasikan melalui API.
- **Rekomendasi:** ganti konstanta dengan batas yang diselaraskan/diturunkan dari katalog dan validasi permission IDs dengan jelas; pertimbangkan hanya menaikkan ke ukuran catalog setelah test API.
- **Dependensi:** sumber catalog tunggal dan test DTO/controller.

### F-09 — MEDIUM: tidak ada test khusus authorization core

- **Kondisi saat ini:** test yang ditemukan hanya root hello; tidak mencakup guards, permission resolution, role mapping, resource access atau anti-lockout.
- **Bukti:** `apps/api/src/app.controller.spec.ts`; `apps/api/test/app.e2e-spec.ts`.
- **Dampak:** temuan guard yang hilang, metadata fail-open, lockout dan role/permission drift tidak tertangkap regresi test.
- **Rekomendasi:** bangun unit/integration tests yang tercantum di §10, prioritaskan module guard resolution dan anti-lockout sebelum refactor.
- **Dependensi:** test database/module setup dan keputusan target policy.

### F-10 — LOW: reconcile additive dapat memulihkan permission baseline yang sengaja dicabut

- **Kondisi saat ini:** `reconcile-rbac.ts` default dry-run dan `--apply` hanya menambahkan link baseline yang hilang, tidak menghapus link tambahan; karena itu ia idempotent untuk keadaan yang sama tetapi tidak dapat membedakan drift dari pencabutan operasional yang disengaja. `seed.ts` juga tidak menyamakan mapping role system existing dengan baseline saat rerun normal.
- **Bukti:** `apps/api/prisma/reconcile-rbac.ts:15-16,102,134-143`; `apps/api/prisma/seed.ts:65-76,94-140`.
- **Dampak:** menjalankan reconcile apply dapat mengembalikan permission yang sengaja dicabut dari system role. Seed dan reconcile memiliki semantik berbeda; baseline source bukan bukti mapping DB aktif.
- **Rekomendasi:** pertahankan baseline sebagai desired source reference, tetapi jadikan perubahan mapping Role Management operasional. Reconcile harus eksplisit tentang additive drift, output perbedaan dan memerlukan review sebelum apply; hindari destructive sync tanpa kebijakan migration yang disetujui.
- **Dependensi:** keputusan ownership baseline vs operasional; tidak ada seed/reconcile dijalankan dalam audit ini.

### F-11 — LOW: permission endpoint daftar role tidak sesuai semantik

- **Kondisi saat ini:** GET roles memakai `approval.workflow.manage`, bukan permission pembacaan role; GET departments juga menggunakan permission yang sama. Ini mengikat query administrasi ke kapabilitas workflow.
- **Bukti:** `apps/api/src/access-control/access-control.controller.ts:70-77`; `apps/api/src/departments/departments.controller.ts:52-66`.
- **Dampak:** role yang seharusnya boleh membaca role/departemen dapat ditolak, sementara pemegang workflow manage mendapat akses pembacaan tersebut tanpa semantik yang jelas.
- **Rekomendasi:** tetapkan permission read yang semantik per resource dan migrasikan metadata/UI bersama; tinjau permission custom aktif sebelum perubahan.
- **Dependensi:** verifikasi mapping produksi/DB sebelum mengganti kontrak endpoint.

## 12. Recommended Target Architecture

1. **Satu authentication boundary yang nyata.** Pilih global API auth guard dengan `@Public()` eksplisit atau wiring guard module bersama yang digunakan setiap controller; bukan deklarasi guard yang provider-nya tidak ada. Publikasi endpoint harus eksplisit. Jangan jadikan decorator metadata sebagai asumsi bahwa guard otomatis aktif.
2. **Feature authorization permission-first.** Semua aksi API dilabeli permission yang bermakna; guard default-deny untuk route internal setelah seluruh route publik dan privat ditandai. PermissionService tetap union role dan setiap izin yang dibutuhkan pada satu endpoint mengikuti AND semantics yang terdokumentasi.
3. **Role guard hanya untuk policy yang benar-benar role identity.** Kurangi feature gating dengan nama role. Untuk prinsip least privilege, role code tidak menjadi bypass di PermissionGuard. Jika workflow atau governance membutuhkan role identity, pisahkan dan dokumentasikan sebagai business rule, bukan permission fitur umum.
4. **Resource policy terpisah.** Service/policy memeriksa ownership, department, sharing, approval assignment, state, lock dan lifecycle setelah feature permission lolos. Ambil actor/resource context secara eksplisit dan test negatif lintas scope.
5. **Role management invariant.** Validasi seluruh permission IDs, lindungi capability admin terakhir dengan transaksi serializable/locking, simpan audit yang konsisten dengan perubahan, dan sediakan jalur break-glass terkontrol. System role mapping tetap dapat dikelola hanya jika invariant aman.
6. **Frontend sebagai proyeksi permission.** Satu helper/context permission mengendalikan menu dan tombol; profile dapat dimuat ulang setelah refresh/mutasi policy. UI hanya menyembunyikan aksi, backend tetap enforcement.
7. **Cache hanya jika terukur dan invalidasi aman.** Hari ini hak dibaca dari DB per request tanpa cache. Bila kelak ditambahkan cache, invalidasi harus mengikuti setiap role mapping, user-role, permission catalog, status user dan transaksi revoke.
8. **Observability dan test.** Authorization deny dicatat dengan actor/action/resource/reason tanpa membocorkan data sensitif; test contract memastikan guard wiring dan resource scopes.

## 13. Recommended Refactoring Sequence

1. **Tutup bypass dan pulihkan route yang rusak:** perbaiki provider wiring Dashboard, Audit dan Approval; tambahkan regression tests anonymous/authorized dan module resolution. Jangan ubah policy lain dalam commit yang sama.
2. **Definisikan route registry:** klasifikasikan setiap route sebagai public atau authenticated; catat permission, role/business restriction, resource policy dan expected status. Jadikan decorator missing sebagai temuan review.
3. **Kunci Role Management:** tambahkan projected-effective-permission invariant dan concurrency control; uji empty mapping, penghapusan admin terakhir dan dua mutasi concurrent.
4. **Pisahkan feature dari resource:** mulai dari satu domain/endpoint; pindahkan role-based feature gate ke permission sesuai policy; pertahankan semua scope dan state checks. Bandingkan API/UI melalui test.
5. **Benahi permission semantik dan DTO:** ganti penggunaan `approval.workflow.manage` yang bukan operasi workflow setelah meninjau mapping aktif; singkronkan max array dengan catalog.
6. **Satukan frontend permission evaluation:** primary role menu diganti/ditambah checks permission; refresh profile ketika izin berubah; verifikasi multi-role scenarios.
7. **Perjelas baseline/reconcile contract:** source baseline mendefinisikan referensi system role; report drift secara eksplisit dan jangan otomatis menghapus mapping operasional custom. Semua apply dijalankan terpisah dengan persetujuan perubahan dan backup sesuai runbook.
8. **Audit ulang dan rollout:** jalankan suite authorization, e2e per role/resource, review endpoint publik, observasi deny rates, lalu deploy bertahap dengan rollback plan.

Urutan ini menempatkan penutupan bypass dan anti-lockout sebelum refactor luas. Perubahan mapping database tidak termasuk pekerjaan audit ini.

## 14. Files Involved

| Area | File utama |
|---|---|
| AuthN/AuthZ guards dan metadata | `apps/api/src/auth/guards/jwt-auth.guard.ts`; `roles.guard.ts`; `permissions.guard.ts`; `strategies/jwt.strategy.ts`; `decorators/roles.decorator.ts`; `decorators/permissions.decorator.ts`; `apps/api/src/authorization/services/permission.service.ts` |
| Guard wiring/controller modules | `apps/api/src/app.module.ts`; `apps/api/src/dashboard/dashboard.controller.ts`; `dashboard.module.ts`; `dashboard.service.ts`; `apps/api/src/audit/audit.controller.ts`; `audit.module.ts`; `apps/api/src/approvals/approvals.controller.ts`; `approvals.module.ts` |
| Role management/lockout | `apps/api/src/access-control/access-control.controller.ts`; `access-control.service.ts`; `apps/api/src/access-control/dto/assign-role-permissions.dto.ts`; `apps/api/src/users/users.service.ts` |
| Document/approval resource policies | `apps/api/src/documents/documents.service.ts`; `apps/api/src/approvals/approvals.service.ts`; `apps/api/prisma/schema.prisma` |
| Baseline and reconcile | `apps/api/prisma/rbac-baseline.ts`; `apps/api/prisma/seed.ts`; `apps/api/prisma/reconcile-rbac.ts` |
| Frontend snapshot/navigation/actions | `apps/web/src/App.tsx`; `apps/web/src/services/api.ts`; `apps/web/src/components/dashboard/DashboardLayout.tsx`; `apps/web/src/config/dashboard.navigation.ts`; `apps/web/src/components/dashboard/role-management/RolesManagement.tsx`; `PermissionMatrix.tsx`; document/version/compare components noted in §8-9 |
| Tests | `apps/api/src/app.controller.spec.ts`; `apps/api/test/app.e2e-spec.ts`; future guard/service/module/resource authorization specs |
| Framework behavior evidence | installed `node_modules/@nestjs/core/guards/guards-context-creator.js` (dependency implementation; verify again on framework upgrade) |

Daftar ini memuat file yang menjadi bukti atau kandidat refactor; audit tidak mengubah file-file tersebut.

## 15. Risks and Dependencies

- **Database state tidak diverifikasi.** Audit ini tidak menjalankan SELECT atau membuka koneksi DB. Mapping aktual user-role-permission, jumlah IT_SUPERADMIN aktif, dan apakah role system mapping sudah berubah dari baseline tidak diketahui. Jalankan query read-only/inventory terpisah sebelum mengubah permission atau menilai dampak produksi.
- **Guard resolver bergantung versi Nest.** Temuan F-01/F-04/F-05 mengikuti paket Nest core yang terpasang saat audit; upgrade framework harus mengulang verifikasi provider resolution dan integration tests.
- **Route publik perlu eksplisit sebelum global default-deny.** Auth/login, refresh, registration dan challenge flows memang memiliki kebutuhan publik/khusus. Salah menandai dapat memutus login, password recovery, health atau onboarding.
- **Permission migration mempengaruhi konfigurasi aktif.** Mengganti role decorator dengan permission dapat memperluas atau mempersempit hak jika mapping DB berbeda dari `rbac-baseline.ts`. Baseline source dan live configuration tidak diasumsikan sama.
- **Refactor resource scope berisiko data exposure.** Pemeriksaan owner, department, direct/global sharing, current approver, lock dan state harus tetap ada dan diuji lintas batas.
- **Anti-lockout memerlukan keputusan bisnis-operasional.** Bundle minimal admin, definisi user aktif dan mekanisme break-glass perlu ditetapkan sebelum invariant diimplementasi.
- **Reconcile adalah operasi data.** Jangan menjalankan `--apply` sebagai bagian refactor code tanpa diff yang direview, backup dan persetujuan change management; audit ini tidak menjalankan seed/reconcile.
- **Cakupan audit statis.** Kesimpulan tentang route runtime yang terpengaruh dibuat dari source dan perilaku resolver dependency; request e2e, database, frontend browser dan environment deployment tidak dieksekusi.

---

**Batas audit:** hanya dokumen audit ini yang dibuat. Tidak ada perubahan source aplikasi, schema, seed, reconcile, frontend, atau database; tidak ada seed/reconcile maupun test yang dijalankan.
