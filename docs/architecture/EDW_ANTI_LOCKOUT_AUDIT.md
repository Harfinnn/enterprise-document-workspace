# EDW Anti-Lockout Protection Audit

**Jenis pemeriksaan:** audit source statis, read-only
**Cakupan:** user/role/permission model, seluruh jalur mutasi yang ditemukan, capability administrasi, status principal, transaksi, audit log, UI, dan recovery
**Batas kepastian:** database aktif tidak dikueri. Baseline source tidak dianggap sebagai mapping production.

## 1. Executive Summary

**Verified finding:** EDW belum memiliki anti-lockout invariant. `PUT /access-control/roles/:roleId/permissions` mengganti seluruh relasi `RolePermission` dalam satu transaksi, dan array kosong valid sehingga semua mapping role dapat dihapus. Validasi memastikan role ada dan permission ID dikenal, tetapi tidak menghitung dampak mapping baru ke effective permission setiap user aktif. (Bukti: `apps/api/src/access-control/access-control.service.ts:122-196`; endpoint dan guards di `apps/api/src/access-control/access-control.controller.ts:100-115`.)

Jika perubahan mencabut kapabilitas pengelolaan akses dari seluruh principal yang benar-benar dapat mengakses endpoint, operasi tetap berhasil. Hanya pada request berikutnya guard membaca keadaan baru dan menolak operasi Role Management. Tidak ada proteksi actor, last administrator, projected state, break-glass route, maupun concurrency control bersama.

Hak efektif adalah gabungan permission dari semua role seorang user. User dapat memiliki banyak role melalui tabel `UserRole`, dan permission yang sama dideduplikasi. Karena itu, menghitung role admin atau memeriksa satu role saja bukan ukuran kecukupan; yang relevan adalah jumlah **principal user aktif yang berbeda** dengan keseluruhan capability yang diperlukan setelah simulasi perubahan. (Bukti: `apps/api/prisma/schema.prisma:121-147,178-223`; `apps/api/src/authorization/services/permission.service.ts:13-42`; `apps/api/src/auth/strategies/jwt.strategy.ts:33-70`.)

Implementasi sekarang memberi akses semua endpoint Access Control melalui kombinasi `RequireRoles('IT_SUPERADMIN')` dan permission per endpoint, kecuali daftar role yang juga menerima `DOCUMENT_CONTROL`. Itu adalah kondisi route yang terverifikasi, bukan rekomendasi agar invariant Anti-Lockout mengandalkan nama role. Rancangan target harus berbasis capability; melepas role gate dari route Access Control merupakan dependensi policy terpisah bila sistem harus benar-benar mengizinkan administrator tanpa code role khusus. Mapping database production dan jumlah principal yang memenuhi syarat tetap belum diketahui.

## 2. Current Data Model

| Model | Struktur relevan | Implikasi Anti-Lockout | Bukti |
|---|---|---|---|
| `User` | UUID, `isActive Boolean @default(true)`, `departmentId String?`, relasi `userRoles`; tidak ada `deletedAt`/soft-delete field pada model. | Principal aktif dapat dihitung melalui `isActive`. Tidak ada penanda penghapusan lunak tambahan. Department bersifat opsional dan tidak membatasi Access Control service. | `apps/api/prisma/schema.prisma:121-147` |
| `Role` | `code` unik, `isSystem`, relasi ke `UserRole` dan `RolePermission`; **tidak ada field status aktif/nonaktif**. | Setiap role yang terhubung dan tidak dihapus ikut menyumbang permission; `isSystem` mengatur proteksi perubahan/penghapusan role metadata, bukan status aktif. | `apps/api/prisma/schema.prisma:178-191` |
| `Permission` | `code` unik dan metadata catalog; **tidak ada field status aktif/nonaktif**. | Permission yang terhubung ke role ikut efektif; katalog tidak menyediakan status disable. | `apps/api/prisma/schema.prisma:193-201` |
| `UserRole` | Join user-role dengan PK gabungan `[userId, roleId]`, FK cascade. | Satu user dapat memiliki beberapa role; satu role dapat dimiliki banyak user. | `apps/api/prisma/schema.prisma:203-213` |
| `RolePermission` | Join role-permission dengan PK gabungan `[roleId, permissionId]`, FK cascade. | Satu role dapat memiliki banyak permission; penghapusan role cascade menghapus links. | `apps/api/prisma/schema.prisma:215-223` |
| Department | User memiliki `departmentId` opsional. Role dan permission tidak memiliki department scope. | Penghitungan access-administration principal tidak dapat mengandalkan department isolation; Access Control bersifat lintas department pada implementasi ini. | `apps/api/prisma/schema.prisma:138-139`; `apps/api/src/access-control/access-control.service.ts:21-119` |

Effective permissions user `u` secara konseptual adalah gabungan `Permission.code` dari semua `RolePermission` pada semua `Role` yang terhubung lewat `UserRole`; hasilnya dideduplikasi. `PermissionService` sendiri tidak mengecek `User.isActive` atau status role. Dalam request yang melewati `JwtAuthGuard`, akun aktif diperiksa lebih dahulu oleh `JwtStrategy`; model role saat ini tidak menyediakan status role untuk difilter. (Bukti: `permission.service.ts:13-42`; `jwt.strategy.ts:33-70`.)

## 3. User and Role Status Rules

### Verified findings

- `JwtStrategy.validate()` mengambil user berdasarkan ID dan menolak user yang tidak ada atau `isActive=false`; ia mengambil semua relasi role serta permission tanpa kondisi status role karena tidak ada field status tersebut (`apps/api/src/auth/strategies/jwt.strategy.ts:28-70`).
- Dalam request dengan JWT, akun aktif dengan nol role tetap dapat terautentikasi, tetapi `roles` dan `permissions` menjadi kosong; guard endpoint yang membutuhkan role/permission menolak akses (`jwt.strategy.ts:58-70`; `PermissionService:35-42`).
- `UsersService.updateRoles()` melarang penggantian role untuk target yang sudah memiliki code `IT_SUPERADMIN`; query role yang dapat diberikan mengecualikan code itu. Penggantian role user lain menggunakan delete-all + create-all di transaksi default dan DTO mewajibkan array tidak kosong (`apps/api/src/users/users.service.ts:367-428`; `apps/api/src/users/dto/update-user-roles.dto.ts:8-13`).
- `UsersService.updateStatus()` melarang self-deactivation dan menolak perubahan status akun mana pun yang memiliki role code `IT_SUPERADMIN`; status dan revokasi refresh token dilakukan di transaksi (`users.service.ts:456-528`). Tidak ada invariant terhadap principal capability terakhir dengan role/custom policy lain.
- Registration approval membuat user dengan `isActive=false` dan membuat relasi role dalam transaksi; principal itu belum memenuhi active-principal condition sampai statusnya diaktifkan (`apps/api/src/registration/registration.service.ts:329-353`).
- User tidak memiliki soft-delete field pada schema yang diperiksa. Role/permission juga tidak memiliki status aktif/nonaktif. Tidak ada filter tambahan “active role” dalam query JWT atau `PermissionService`.

### Risk

Proteksi user yang mengandalkan literal `IT_SUPERADMIN` tidak melindungi perubahan `RolePermission`. Selain itu, perubahan role/status melalui jalur berbeda tidak diserialisasi dengan perubahan permission role. Role inactive tidak dapat diuji karena konsep statusnya memang belum ada pada schema.

## 4. Permission Administration Capability Matrix

Ini adalah permission yang benar-benar dipakai endpoint, bukan hasil perkiraan dari nama. `RequireRoles` adalah gate tambahan aktual; kolom permission menunjukkan decorator endpoint.

| Capability | Endpoint / action | Permission aktual | Catatan implementasi |
|---|---|---|---|
| Melihat daftar role | `GET /access-control/roles` | `approval.workflow.manage` | `RequireRoles('IT_SUPERADMIN','DOCUMENT_CONTROL')`; permission semantiknya terkait workflow, bukan role read. `access-control.controller.ts:70-78`. |
| Membaca permission milik role | `GET /access-control/roles/:roleId/permissions` | `role.read` | Hanya role `IT_SUPERADMIN` menurut decorator. `access-control.controller.ts:90-98`. |
| Melihat katalog permission | `GET /access-control/permissions` | `permission.read` | Hanya `IT_SUPERADMIN`. `access-control.controller.ts:80-88`. |
| Mengubah permission milik role | `PUT /access-control/roles/:roleId/permissions` | `role.permission.assign` | Hanya `IT_SUPERADMIN`; replace-all mapping. `access-control.controller.ts:100-115`; service `access-control.service.ts:122-213`. |
| Membuat role | `POST /access-control/roles` | `role.create` | Hanya `IT_SUPERADMIN`. `access-control.controller.ts:56-68`. |
| Mengubah role custom | `PATCH /access-control/roles/:roleId` | `role.update` | Hanya `IT_SUPERADMIN`; service menolak update system role. `access-control.controller.ts:132-145`; service `access-control.service.ts:405-427`. |
| Menghapus role custom | `DELETE /access-control/roles/:roleId` | `role.delete` | Hanya `IT_SUPERADMIN`; system role dan role yang masih dipakai user/workflow/approval tidak dapat dihapus. `access-control.controller.ts:118-130`; service `access-control.service.ts:280-382`. |
| Mengubah membership user-role | `PATCH /users/:id/roles` | `user.role.assign` | Class guard UsersController juga mensyaratkan role IT; service melarang target IT dan assignment role IT. Bukan mutasi RolePermission. `apps/api/src/users/users.controller.ts:33,120-134`; `users.service.ts:367-428`. |

**Source catalog mismatch:** baseline mendefinisikan `role.permission.read`, tetapi endpoint detail memakai `role.read`; jangan menggunakan `role.permission.read` sebagai substitusi tanpa policy migration. Baseline juga memiliki permission operasi catalog create/update/delete, tetapi endpoint Access Control yang ditemukan untuk daftar catalog hanya memakai `permission.read`. Sumber: `apps/api/prisma/rbac-baseline.ts:229-252`.

**Capability minimum untuk mengelola mapping yang sudah ada:** secara fungsi, principal harus dapat menemukan role (`approval.workflow.manage` pada endpoint list saat ini), membaca katalog (`permission.read`), membaca mapping role (`role.read`), dan menyimpan mapping (`role.permission.assign`). Full role lifecycle menambah `role.create`, `role.update`, dan `role.delete`. Ini daftar kapabilitas route aktual; ia tidak menyatakan `approval.workflow.manage` sebagai desain permission yang tepat.

Untuk menjaga capability yang dapat benar-benar dipakai, perhitungan deployment saat ini juga harus menyadari controller mengharuskan IT role untuk detail/catalog/update/create/delete, dan IT atau Document Control untuk list. Ini ketidaksesuaian implementasi terhadap tujuan role-agnostic. **Recommendation:** definisikan invariant berdasarkan operasi/capability permission; dalam migrasi terpisah normalkan role gates dan permission semantik agar capability benar-benar cukup tanpa kode role khusus.

Frontend `RolesManagement` menampilkan Manage/Permission Matrix dari daftar role dan `PermissionMatrix` memuat katalog, detail mapping, lalu mengirim `permissionIds` ke endpoint PUT (`apps/web/src/components/dashboard/role-management/RolesManagement.tsx:315,484-493`; `PermissionMatrix.tsx:60-95,148-172`). UI mengirim keadaan pilihan lengkap, cocok dengan replace-all backend. Frontend bukan perlindungan server. DTO menerima array kosong (tidak ada `ArrayNotEmpty`), sehingga jalur kosong ke service tetap valid; `apps/api/src/access-control/dto/assign-role-permissions.dto.ts:8-13`.

## 5. Permission Assignment Mutation Flow

### Primary permission mapping path

1. Access Control controller menjalankan JWT, Roles dan Permissions guard; method assignment meminta `IT_SUPERADMIN` dan `role.permission.assign` (`access-control.controller.ts:30-32,100-115`).
2. `assignRolePermissions()` membaca role, menghapus duplikasi ID, memastikan semua permission ID ada (`access-control.service.ts:127-161`).
3. Di dalam `$transaction`, service mengecek ulang keberadaan role, menjalankan `rolePermission.deleteMany`, lalu `createMany` untuk pilihan baru jika tidak kosong (`:163-196`). Ini atomic replace-all; kegagalan di dalam transaction membatalkan delete dan inserts bersama-sama.
4. Transaction tidak menentukan `isolationLevel`, tidak melakukan query seluruh active principals/projected permissions, tidak mengecek actor atau minimum principal, dan tidak memperoleh global coordination lock (`:163-196`). Validasi permission ID dan role existence bukan validasi Anti-Lockout.
5. Setelah commit, service mencatat `ROLE_PERMISSIONS_UPDATED` dan daftar permission baru/count; metadata tidak mencatat mapping sebelumnya (`:198-210`). Lalu ia membaca mapping yang baru (`:212-213`). `AuditLogService.log()` menangkap kegagalan tulis dan hanya mencatat error logger, jadi audit DB tidak dijamin (`apps/api/src/audit/audit-log.service.ts:19-38`).

### Other mutation paths affecting projected principals or role state

| Mutasi | Lokasi | Transaction/concurrency observation |
|---|---|---|
| UserRole replace-all | `UsersService.updateRoles()` | Delete-all + create-all transaction, default isolation; tidak ada invariant principal. Target IT ditolak, tetapi ini tidak menyerialisasi dengan permission changes (`users.service.ts:367-428`). |
| User active status | `UsersService.updateStatus()` | Update status + refresh-token revocation transaction, default isolation; tidak mengecek capability user aktif terakhir. IT target ditolak berdasarkan role code (`users.service.ts:456-528`). |
| Aktivasi user | `AccountActivationService.activate()` | Mengubah user inactive menjadi active di transaksi aktivasi (`apps/api/src/auth/services/account-activation.service.ts:80-141`). Karena user-role dapat sudah ditetapkan saat registration approval, aktivasi mengubah himpunan candidate active principals. |
| UserRole create saat registrasi approved | `RegistrationService.reviewRequest()` path | User baru dibuat inactive lalu UserRole dibuat di transaksi; belum aktif sampai aktivasi (`registration.service.ts:329-353`). |
| Hapus custom role | `AccessControlService.deleteRole()` | Melarang system role dan role yang masih dipakai; validasi dependencies diulang di transaksi Serializable (`access-control.service.ts:280-382`). Tidak ada retry P2034 terlihat pada fungsi ini; operation menghapus relasi permission role yang tidak assigned ke user menurut precondition. |
| Buat/update role metadata | `AccessControlService.createRole()/updateRole()` | Create membuat custom role tanpa user/permission mapping; update metadata custom role saja. Bukan perubahan effective permission langsung (`access-control.service.ts:216-278,405-445`). |
| Baseline/seed tooling | `prisma/seed.ts`, `prisma/reconcile-rbac.ts`, `prisma/seed-superadmin.ts` | Bukan endpoint runtime. Seed mempertahankan mapping role system existing; reconcile apply menambah mapping baseline hilang. Bootstrap script hanya membuat user baru ketika email belum ada dan role IT ada. Tidak dijalankan dalam audit. (`seed.ts:93-138`; `reconcile-rbac.ts:116-149`; `seed-superadmin.ts:30-69`.) |

Static search terhadap `apps/api/src` dan `apps/api/prisma` menemukan mutasi runtime langsung `RolePermission` pada AccessControlService assignment dan role deletion; `UserRole` berubah di UsersService dan RegistrationService. Seeder/reconcile/bootstrap adalah jalur operasional terpisah. Audit tidak melakukan query DB, seed atau reconcile.

## 6. Current Anti-Lockout Protection

| Proteksi | Status terverifikasi |
|---|---|
| Cek role ada, permission IDs valid, role di-revalidate di dalam transaksi mapping | **Ada**, tetapi hanya validasi integritas input, bukan projected capability. `access-control.service.ts:127-196`. |
| Replace permission atomic | **Ada**; delete dan insert berada pada satu transaksi callback. Tidak berarti aman dari lockout. `:163-196`. |
| Cegah pengosongan semua permission | **Tidak ada**; DTO tidak punya `ArrayNotEmpty`, service melewati `createMany` untuk array kosong. `assign-role-permissions.dto.ts:8-13`; service `:182-195`. |
| Cegah actor mencabut capability dirinya | **Tidak ada**. Tidak ada pengecekan projected rights actor maupun pemilik mapping. `access-control.service.ts:122-213`. |
| Cegah administrator terakhir kehilangan akses | **Tidak ada**. Tidak menghitung active users/effective permissions setelah perubahan. |
| Cegah dua perubahan bersamaan | **Tidak ada pada assignment permission**. Transaction tidak menyetel isolasi atau lock; tidak ada invariant retry/serialization handler. |
| Proteksi perubahan membership/status IT role | **Ada, role-code based** pada UsersService. Bukan pengganti proteksi permission mapping dan tidak menjamin role lain. `users.service.ts:392-413,489-493`. |
| Audit perubahan permission | **Dicoba setelah commit**, hanya mencatat mapping baru; log error di-swallow oleh AuditLogService. Tidak ada before snapshot atau deny log khusus anti-lockout. `access-control.service.ts:198-210`; `audit-log.service.ts:19-38`. |
| Break-glass / recovery workflow | **Tidak ditemukan** di code/docs yang ditelusuri. `seed-superadmin.ts` bukan jalur pemulihan mapping yang andal: mensyaratkan role ada, email bootstrap belum dipakai, dan tidak memperbaiki mapping role existing. `seed.ts` juga mempertahankan mapping role system existing (`seed.ts:93-118`). Reconcile additive dapat memulihkan permission baseline yang hilang hanya bila baseline/DB cocok, namun merupakan operasi manual terpisah dan tidak didesain sebagai break-glass. |

### Verified Finding

Penggantian mapping berjalan atomic, tetapi tidak ada projected-principal check, actor/last-principal invariant, atau coordination lock. Empty permission set dapat disimpan. Source: `apps/api/src/access-control/access-control.service.ts:122-213`; `apps/api/src/access-control/dto/assign-role-permissions.dto.ts:8-13`.

### Risk

Satu mapping update dapat menghilangkan kapabilitas dari banyak user sekaligus; perubahan yang terpisah atau aktivasi/deaktivasi concurrent dapat membuat seluruh principal tidak memenuhi bundle setelah commit. Audit log yang gagal disimpan tidak menghentikan perubahan dan tidak tersedia catatan database yang terjamin.

### Recommendation

Dalam tahap implementasi berikutnya, simulasikan hak user aktif hasil gabungan seluruh role di transaction yang sama dengan mutasi; serialisasikan semua writer yang mempengaruhi eligibility dan simpan audit before/after secara durable. Jangan memakai role name sebagai bypass atau sebagai hitung jumlah administrator.

### Open Question

Organisasi perlu menetapkan minimum principal aktif, capability bundle final, gate role yang akan dipakai endpoint Access Control, serta prosedur dan approver recovery sebelum desain runtime dapat dibekukan.

## 7. Scenario-Based Risk Analysis

| Skenario | Hasil dari implementasi aktual | Risiko |
|---|---|---|
| Semua permission satu role dihapus | Replace-all menerima daftar kosong dan commit. User yang hanya memperoleh hak dari role itu kehilangan permission saat request selanjutnya; role row tetap ada. Jika user memiliki role lain, permission gabungan dari role lain masih efektif. | Tinggi bila role itu memuat satu-satunya capability administrasi principal aktif. |
| Semua role milik satu user kehilangan permission administrasi | Permission union tidak lagi memenuhi kebutuhan guard. User dapat tetap login jika aktif, tetapi endpoint admin mengembalikan 403 karena permission/role metadata tidak terpenuhi. | Lockout untuk principal itu; tidak bisa dipulihkan lewat endpoint yang sama bila tidak ada principal lain. |
| Administrator terakhir mengubah permission pada role yang digunakannya | Operasi tidak memeriksa actor atau admin terakhir; commit tetap terjadi. Request selanjutnya memakai mapping DB terkini dan ditolak. Dapat pula menghapus capability admin untuk principal lain yang berbagi role. | Skenario langsung yang memungkinkan lockout sistemik. |
| Dua administrator melakukan perubahan bersamaan | Tiap replacement atomic sendiri, tetapi tidak ada satu invariant lintas seluruh principal yang dilindungi/di-lock. Dua perubahan ke role berbeda dapat masing-masing menganggap principal lain tetap memenuhi bundle lalu keduanya commit. | Write skew/last-admin loss. Untuk role sama, hasil competing replacement juga tidak ditentukan sebagai kebijakan; tidak ada conflict response/retry yang menjamin tujuan. |
| User memiliki dua role, hanya satu role diubah | Effective permission adalah union keduanya. User tetap capable jika role kedua sendiri memasok seluruh required set; permission yang dibagi antara role dapat tetap lengkap selama keduanya digabung. | Pemeriksaan per-role salah: dapat menolak aman atau mengizinkan lockout. Hitung set per principal, gabung dulu, lalu evaluasi seluruh capability. |
| User nonaktif tetapi role masih memiliki permission | `JwtStrategy` menolak akun sebelum controller/permission guard. User nonaktif tidak boleh dihitung sebagai active principal meski mapping tersimpan. | Query hitung tanpa `User.isActive` dapat memberi false assurance. |
| Role masih ada tetapi “nonaktif” | Tidak dapat terjadi sebagai status model: Role tidak memiliki `isActive`/disabled. Semua role linked dihitung sampai relasi/role dihapus. | Rancangan query jangan menciptakan asumsi active-role flag. Jika kelak ditambahkan, invariant dan resolver harus sama-sama memperlakukannya. |
| Menghitung jumlah role admin | Tidak memadai. Satu user bisa memiliki beberapa role; role dapat memiliki banyak user; Role tidak memiliki active state; capability dapat dibagi antar role user; permission mutation dapat mengosongkan mapping tanpa menghapus role. | Hitung jumlah user aktif berbeda dengan projected effective bundle, bukan row Role atau jumlah role. |
| Hanya memeriksa permission actor yang melakukan mutasi | Actor bisa tetap memiliki izin dari role lain sementara principal lain yang bergantung pada mapping target kehilangan semua kemampuan. Sebaliknya, actor mungkin kehilangan hak tetapi masih ada recovery principal lain. | Actor-self-preservation bukan last-principal invariant dan tidak menyelesaikan concurrency. |

Jumlah pengguna aktif, role assignment, dan mapping yang benar-benar ada di database tidak diketahui dalam audit ini. `rbac-baseline.ts` adalah baseline source; bukan keadaan database.

## 8. Proposed Capability-Based Invariant

### Recommendation

Definisikan capability administrasi sebagai daftar operasi yang dapat dilakukan (lihat §4), bukan role code. Untuk mencegah kehilangan kemampuan memulihkan mapping, invariant minimum yang disarankan ialah **sekurang-kurangnya dua user aktif yang berbeda** tetap dapat membaca role list, membaca catalog, melihat mapping dan menetapkan mapping setelah perubahan. Dua principal mengurangi single point of failure; tetapkan nilai ini sebagai konfigurasi/operational policy setelah organisasi menyetujui availability target. Jika kebijakan awal hanya menghendaki satu, dokumentasikan bahwa satu principal masih merupakan SPOF.

Jangan menghitung dua role milik orang yang sama sebagai dua principal. Untuk full role lifecycle, dapat ditetapkan bundle kedua yang menambahkan `role.create`, `role.update`, dan `role.delete`; bedakan dari minimum recovery bundle supaya kebutuhan create/delete tidak membuat pemulihan mapping mustahil.

### Verified policy dependency

Saat ini controller tetap mensyaratkan literal `IT_SUPERADMIN` untuk assignment, katalog, detail, create/update/delete. Maka principal yang memenuhi permission bundle saja belum benar-benar dapat memanggil operasi tersebut. Untuk memenuhi ketentuan role-agnostic, rekomendasi desain adalah menyamakan API enforcement dengan permission capability dalam policy refactor terpisah. Sampai perubahan policy itu disetujui dan selesai, proyeksi harus menandai route ineligibility yang berasal dari decorator sebagai dependency—tanpa menjadikan `IT_SUPERADMIN` sebagai definisi invariant atau membuat bypass khusus untuknya.

**Risk:** menerapkan invariant di atas kode route saat ini tanpa menyelesaikan gap decorator dapat memberi kesimpulan salah tentang user yang mampu melakukan recovery. **Open question:** apakah migration authorization berikutnya mencabut role gate untuk capability ini sekaligus, atau menunda Anti-Lockout runtime sampai policy konsisten?

## 9. Projected Effective Permission Algorithm

Pseudocode konseptual untuk satu mutasi RolePermission target role `R` dengan permission baru `Pnew`:

1. Dalam transaksi yang sama dengan mutasi, ambil seluruh User dengan `isActive=true`; tidak ada soft-delete field untuk ditambahkan ke filter. Ambil seluruh UserRole mereka dan RolePermission dari semua role terkait.
2. Bentuk `currentEffective[user] = union(permission.code)` dari semua role user; deduplikasi per user.
3. Untuk setiap user aktif, buat projected union: semua mapping yang tidak berubah ditambah `Pnew` untuk role `R` jika user terhubung ke `R`; mapping role `R` yang lama tidak ikut. Jika user tidak memakai `R`, set tidak berubah.
4. Evaluasi seluruh permission minimum pada setiap user secara AND. Evaluasi satu user setelah seluruh role digabung; jangan membagi required permission antar principal.
5. Hitung principal user yang berbeda yang tetap dapat menjalankan kapabilitas route berdasarkan policy yang benar-benar berlaku. Karena role guard saat ini ada, catat route eligibility mismatch seperti §8 dan jangan menyebut principal yang tidak dapat melewati guard sebagai recovery-capable.
6. Tolak perubahan dengan conflict/validation response bila jumlah projected principal di bawah threshold yang telah ditentukan; jangan menulis mapping.
7. Commit mapping dan audit sukses secara konsisten; untuk penolakan, tulis security audit record terpisah agar rollback invariant tidak menghapus catatan penolakan.

Algoritma harus menghitung efek `UserRole`, `isActive`, role deletion, dan perubahan catalog yang relevan jika operasi-operasi tersebut masuk jalur runtime. Role tidak memiliki status aktif saat ini. Reconciliation/seed adalah jalur operasional dan harus dikoordinasikan dengan prosedur perubahan yang sama sebelum dijalankan.

## 10. Transaction and Concurrency Strategy

### Existing transaction patterns

Database provider di schema adalah PostgreSQL (`apps/api/prisma/schema.prisma:1-7`). Assignment RolePermission menggunakan interactive transaction tanpa `isolationLevel` (`access-control.service.ts:163-196`), sehingga tidak menunjukkan serialization policy khusus; default PostgreSQL lazimnya READ COMMITTED. `deleteRole()` sudah secara eksplisit memakai `Prisma.TransactionIsolationLevel.Serializable` (`:321-382`), tetapi itu hanya melindungi operasi tersebut dan tidak dibagi sebagai lock/invariant dengan assignment, user-role update, atau status user. `UsersService.updateRoles()` dan `updateStatus()` juga memakai transaction tanpa isolation eksplisit (`users.service.ts:417-428,509-528`). Tidak ditemukan retry P2034 untuk seluruh rangkaian ini.

### Recommendation to evaluate in implementation design

- Jalankan projected read, validasi invariant, dan perubahan mapping di satu interactive transaction; jangan menghitung projected state sebelum transaction lalu menulis sesudahnya.
- Gunakan serialization point bersama untuk semua mutasi yang dapat mengubah eligibility: RolePermission assignment/deletion, UserRole assignment, user activation/deactivation. Jalur aktivasi akun juga perlu ikut protocol (`apps/api/src/auth/services/account-activation.service.ts:80-141`). Alternatif yang perlu dibandingkan: serializable transaction dengan bounded retry khusus serialization conflict, atau PostgreSQL transaction-scoped advisory lock yang sama di semua jalur mutasi. Lock harus diambil sebelum membaca projection; setiap writer relevant harus menghormatinya.
- Serializable saja di assignment endpoint tidak cukup bila writer status/user-role tidak ikut aturan serialisasi yang sama. Advisory lock juga tidak efektif bila seed, reconcile, atau jalur lain menulis tanpa lock; operasional perlu change window atau mekanisme koordinasi yang ekuivalen.
- Prisma/adapter-pg mendukung transaksi interaktif yang sudah dipakai project. Uji isolation, error serialization (`P2034`/SQLSTATE), retry bounded/idempotent, timeout, dan failure response dengan PostgreSQL integration test. Jangan retry constraint/business error.
- Jangan menahan lock selama audit/network I/O. Tulis state dan audit sukses dalam satu batas atomik bila diperlukan; log penolakan dilakukan setelah rollback melalui jalur audit yang tidak tertelan diam-diam. Hindari nested transaction.

Ini rekomendasi evaluasi, bukan implementasi yang telah diverifikasi. Pilihan final perlu menguji skema query Prisma, adapter PostgreSQL aktual, tingkat kontensi, urutan lock, dan semua writers.

## 11. Recovery Strategy

### Prevention in application

Tolak perubahan sebelum commit jika projected active-principal count turun di bawah threshold. Jangan tambahkan endpoint rahasia, bypass role name, atau izin darurat implisit. Beri response yang menjelaskan perubahan akan menghilangkan administrator akses terakhir tanpa membeberkan daftar user lain.

### Operational recovery

Belum ditemukan break-glass workflow di source/docs yang dicari. Tetapkan prosedur terkontrol sebelum fitur Anti-Lockout release: change ticket/incident; persetujuan dua pihak berwenang; identitas operator individual; snapshot read-only dari user active, semua role mappings dan permission; script ter-review yang dibatasi pada mapping yang diperlukan; transaksi dan backup sesuai prosedur database; verifikasi access setelah perubahan; serta pencatatan actor, alasan, before/after dan approval di audit eksternal/immutable.

`seed-superadmin.ts` hanya membuat akun baru ketika email belum terdaftar dan mensyaratkan role IT ada (`apps/api/prisma/seed-superadmin.ts:30-69`). Ia tidak memperbaiki `RolePermission` role existing. `seed.ts` sengaja mempertahankan permission mapping role system existing (`apps/api/prisma/seed.ts:93-118`). `reconcile-rbac.ts --apply` secara additive dapat memasang permission yang missing dari baseline (`apps/api/prisma/reconcile-rbac.ts:116-149`), tetapi tidak menghapus extra mappings; itu belum prosedur recovery yang aman secara umum karena baseline source belum tentu sama dengan konfigurasi yang disetujui/aktif. Tidak satu pun dijalankan dalam audit.

### Audit trail

Log perubahan seharusnya durable dan dapat membandingkan before/after permission codes, actor, target role, timestamp, request/correlation ID, approval/incident reference, hasil (commit/denied), dan alasan. Saat ini mutation log setelah commit berisi mapping baru saja; `AuditLogService` menangkap error database sehingga keberhasilan perubahan tidak menjamin log persisted. Untuk recovery, simpan catatan di sistem terpisah yang aksesnya tidak bergantung pada EDW authorization yang sedang pulih, lalu sinkronkan ke EDW bila pulih.

## 12. Implementation Recommendation

1. Putuskan minimum recovery capability bundle dan jumlah principal (rekomendasi availability: dua akun aktif yang berbeda); definisikan arti “dapat mengelola access” secara operasional.
2. Bereskan policy gap terkait role gates dan endpoint list-role permission yang saat ini memakai `approval.workflow.manage`; pastikan capability model sama dengan route enforcement sebelum projected count dipercaya.
3. Inventaris seluruh writer yang dapat mengubah projected eligibility dan tetapkan satu concurrency protocol untuk semua writer, termasuk activation/status, UserRole, RolePermission, delete role, serta operasi tooling.
4. Implementasikan projection + invariant dan mutasi pada satu transaction boundary dengan conflict retry/response terbatas; jangan menambahkan bypass role.
5. Jadikan audit sukses atomik/terjamin dan rejection log durable; sertakan before/after snapshot dan operator metadata.
6. Dokumentasikan break-glass dengan approval dua pihak, script ter-review dan recovery test. Jangan menganggap seed atau reconcile sebagai runbook.
7. Tambahkan PostgreSQL integration/concurrency tests: empty mapping ditolak; satu dari dua admin hilang masih lolos; terakhir ditolak; split permission antar role dihitung benar; dua role pada satu user hanya satu principal; inactive user tidak dihitung; dua concurrent role edits/status changes tidak dapat keduanya menghapus administrator terakhir; audit success/denial durable.
8. Sebelum rollout, lakukan read-only inventory pada DB target dan bandingkan baseline source; tidak dilakukan dalam audit ini.

## 13. Files Inspected

| File | Fungsi yang ditinjau |
|---|---|
| `apps/api/prisma/schema.prisma` | `User`, `Role`, `Permission`, `UserRole`, `RolePermission`, Department, provider. |
| `apps/api/src/access-control/access-control.controller.ts` | Decorator role/permission pada capability endpoint. |
| `apps/api/src/access-control/access-control.service.ts` | Permission replacement, role CRUD, transaction/isolation, audit, dependency checks. |
| `apps/api/src/access-control/dto/assign-role-permissions.dto.ts` | Permission IDs validation; empty set allowed. |
| `apps/api/src/users/users.controller.ts`; `users.service.ts`; `users/dto/update-user-roles.dto.ts` | UserRole/status mutations dan safeguards. |
| `apps/api/src/registration/registration.service.ts`; `apps/api/src/auth/services/account-activation.service.ts` | UserRole creation saat approval registration, initial inactive status, dan aktivasi user yang mengubah candidate principal aktif. |
| `apps/api/src/auth/strategies/jwt.strategy.ts` | Active-user authentication, role/permission graph loading. |
| `apps/api/src/authorization/services/permission.service.ts` | Effective permission union implementation. |
| `apps/api/src/audit/audit-log.service.ts` | Persistence/error behavior audit log. |
| `apps/api/prisma/rbac-baseline.ts`; `seed.ts`; `reconcile-rbac.ts`; `seed-superadmin.ts` | Baseline and operational bootstrap/reconciliation semantics; not executed. |
| `apps/web/src/components/dashboard/role-management/RolesManagement.tsx`; `PermissionMatrix.tsx` | Role selection, catalog/mapping reads, replace-all UI request. |
| `apps/api/test/app.e2e-spec.ts`; `apps/api/test/authorization-guard-wiring.e2e-spec.ts`; `apps/api/src/app.controller.spec.ts` | Test inventory. No Anti-Lockout-specific test was found. |

## 14. Open Questions and Assumptions

### Open questions

1. Apakah availability requirement mensyaratkan minimum satu atau dua principal individual dengan access-administration capability? Rekomendasi audit: dua untuk menghindari single point of failure.
2. Apakah `approval.workflow.manage` memang sengaja menjadi permission untuk listing role, atau terjadi ketidaksesuaian yang perlu diperbaiki sebelum mendefinisikan capability bundle?
3. Apakah semua Access Control endpoints memang harus hanya untuk IT_SUPERADMIN, atau permission adalah sumber authorization yang akan digunakan tanpa role-name gate?
4. Siapa pemegang otoritas break-glass, approval dual-control apa yang diperlukan, dan database runbook apa yang disetujui?
5. Apakah seeding/reconciliation dapat dijalankan bersamaan dengan perubahan role pada production? Jika ya, bagaimana tooling ikut serialization protocol?
6. Apakah perubahan RolePermission perlu audit before/after yang wajib commit bersama mapping, dan berapa retention/integrity requirement-nya?

### Assumptions and limits

- Tidak ada koneksi/SELECT database; jumlah user aktif, user-role links, permission mapping aktif dan jumlah current capable principals **unknown**.
- `rbac-baseline.ts` dipakai untuk memahami permission source; tidak menganggap database mengikuti baseline.
- Role tidak aktif/aktif belum menjadi konsep schema. Seluruh Role yang terhubung diperlakukan aktif oleh implementasi.
- Hasil pencarian break-glass terbatas pada source dan docs repository; tidak menguji prosedur operasi di luar repo.
- Audit bersifat read-only: tidak ada source file, schema, migration, role, permission mapping, database, seed atau reconcile yang diubah/dijalankan. Tidak ada test atau build dijalankan.

