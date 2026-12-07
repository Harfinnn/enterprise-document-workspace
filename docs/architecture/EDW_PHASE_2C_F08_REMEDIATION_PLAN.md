# EDW Phase 2C — F-08 Remediation Plan

Tanggal: 4 Desember 2026
Status: audit source read-only; belum diremediasi
Severity: LOW — authorization guardrail

## Ringkasan

F-08 masih ada pada source. `RolesGuard` dan `PermissionsGuard` mengembalikan `true` ketika metadata yang menjadi tanggung jawab guard tersebut tidak ditemukan atau berisi array kosong. Ini membuat kedua guard bisa dipakai bersama pada route yang memakai hanya salah satu jenis policy. Konsekuensinya, guard tidak dapat membedakan konfigurasi yang memang sengaja role-only/permission-only dari decorator yang terlupa.

Tidak ditemukan bukti source bahwa ketiga perubahan F-03, F-06, atau F-07 meninggalkan endpoint baru tanpa policy yang sesuai. Pemindaian route terkini menunjukkan handler pada controller protected memiliki role dan/atau permission metadata, sedangkan beberapa route lain secara eksplisit memakai JWT saja, role saja, credential challenge, atau sengaja public. F-08 adalah kekurangan jaminan kelengkapan policy untuk perubahan mendatang, bukan bukti bahwa semua route tanpa permission dapat diakses anonim.

Rekomendasi aman adalah mempertahankan behavior runtime kedua guard dan menambahkan route-policy completeness test. Test harus menemukan seluruh route handler controller yang terdaftar, mengharuskan setiap handler dicatat dalam policy manifest dengan klasifikasi serta alasan, lalu membandingkan klasifikasi itu dengan metadata/guards aktual. Role-only dan JWT-only adalah policy sah; permission tidak boleh diwajibkan secara global.

## Deskripsi Temuan Awal dan Status

Audit awal menyebut F-08 `PERMISSION_MISSING`, severity LOW, karena ketiadaan metadata role atau permission diperlakukan sebagai izin. Bukti audit awal mengutip guard dan handler monitoring F-03 serta lookup F-07. F-03 telah menambahkan `organizational-insights.read`; F-07 kini memberi `/users/departments` permission `user.read` dan memisahkan upload department options dengan `document.upload`. Dengan demikian dua contoh historis tersebut sudah diperbaiki pada source.

F-08 sendiri belum selesai: perilaku generik guard tetap sama. Status terbaru mencatat F-08 sebagai guardrail tertunda dan menyarankan route-policy completeness test, tanpa default-deny global.

## Bukti Source Terkini

### Guard behavior

- `apps/api/src/auth/guards/roles.guard.ts:19-28`: `getAllAndOverride(ROLES_KEY, [handler, class])`; metadata tidak ada atau array kosong menghasilkan `true`.
- `apps/api/src/auth/guards/permissions.guard.ts:20-32`: `getAllAndOverride(PERMISSIONS_KEY, [handler, class])`; metadata tidak ada atau array kosong menghasilkan `true`.
- `apps/api/src/auth/decorators/roles.decorator.ts:4-7` dan `apps/api/src/auth/decorators/permissions.decorator.ts:4-7`: decorator hanya menyimpan array metadata; tidak ada validasi untuk array kosong atau deklarasi alasan pengecualian.
- `apps/api/src/app.module.ts:74-80`: satu-satunya global guard adalah `ThrottlerGuard`; JWT, role, dan permission tetap per-controller/per-handler.

`PermissionsGuard` ketika menerima permission non-kosong tetap memanggil `PermissionService.hasAllPermissions()`. `apps/api/src/authorization/services/permission.service.ts:10-72` mengambil permission dari seluruh role user dan mensyaratkan semua permission diminta. `RolesGuard` menerima bila setidaknya satu role cocok. Kedua perilaku ini mendukung multiple roles dan tidak menjadi root cause F-08.

### Inventaris route dan policy yang ditemukan

| Controller/route family | Policy yang tampak di source terkini | Klasifikasi yang harus diakui test |
|---|---|---|
| `AppController GET /` | Tanpa JWT/role/permission; hanya hello/status sederhana | `PUBLIC` dengan alasan eksplisit |
| `AuthController` login, refresh, logout, forgot/reset/activation/email verification | Login/public atau credential/challenge-token flow; throttling ada pada sebagian endpoint | `PUBLIC_CREDENTIAL` atau `CHALLENGE_TOKEN`, dengan alasan dan mekanisme credential/throttle yang diharapkan |
| `AuthController` `/me`, profile/photo/phone, send-verification, change-password | `JwtAuthGuard`; tindakan self-service memakai identity request dari token | `JWT_SELF_SERVICE`; profile resource harus tetap terikat ke subject aktif |
| `AuthController` admin-check, test-email, test-whatsapp | `JwtAuthGuard` + `RolesGuard` + `IT_SUPERADMIN` | `JWT_ROLE_ONLY` (role-only memang sengaja) |
| `AuthController` audit-check | `JwtAuthGuard` + `PermissionsGuard` + `audit.read` | `JWT_PERMISSION_ONLY` |
| `RegistrationController POST /` | Public registration dan throttled; tidak memakai JWT | `PUBLIC_THROTTLED` |
| `RegistrationController /admin/*` | JWT + role `IT_SUPERADMIN` + permission spesifik | `JWT_ROLE_AND_PERMISSION` |
| `DashboardController GET /dashboard/overview` | JWT + role `IT_SUPERADMIN`, tanpa permission | `JWT_ROLE_ONLY`; tidak boleh ditolak hanya karena tidak punya permission |
| `ApprovalsController` | Semua route JWT; handler memiliki permission; submit juga `DEPARTMENT_HEAD` | `JWT_PERMISSION` atau `JWT_ROLE_AND_PERMISSION`; resource/workflow scope diuji terpisah |
| `AuditController` | Guard JWT/role/permission pada controller; handler meminta `audit.read` | `JWT_ROLE_AND_PERMISSION` |
| `DepartmentsController` | Guard JWT/role/permission; handler meminta permission; workflow options juga allowlist role IT/DC | `JWT_PERMISSION` atau `JWT_ROLE_AND_PERMISSION`, dengan class-vs-handler override diperiksa |
| `DocumentTypesController` | Guard JWT/role/permission; setiap route meminta permission | `JWT_ROLE_AND_PERMISSION` |
| `AccessControlController` | Guard JWT/role/permission; insights juga role MANAGEMENT | `JWT_PERMISSION` atau `JWT_ROLE_AND_PERMISSION` |
| `UsersController` | Guard JWT/role/permission; route kini meminta permission; upload options punya role IT/DC eksplisit | `JWT_ROLE_AND_PERMISSION` |
| `DocumentsController` | Guard JWT/permission; seluruh handler yang dipindai meminta permission, service menerapkan scope resource | `JWT_PERMISSION_AND_RESOURCE_POLICY` |

Inventaris route saat ini terdapat di `apps/api/src/*/*.controller.ts`; daftar lengkap method route dapat dihasilkan dari route metadata Nest, bukan ditebak dari frontend. Tidak tampak controller tambahan selain keluarga di tabel saat pemeriksaan `@Controller` terkini.

### Katalog, baseline, DTO, service, dan frontend

- `apps/api/prisma/rbac-baseline.ts:8-408` memuat permission catalog dan `:417-651` memuat system-role baseline. File ini menentukan definisi permission serta baseline role, bukan daftar policy yang diwajibkan bagi tiap endpoint. Mengubahnya tidak menyelesaikan deteksi decorator yang hilang.
- DTO memvalidasi bentuk/isi request; DTO tidak menyatakan apakah route public, JWT-only, role-only, permission-only, atau memerlukan gabungan policy.
- Service memuat pemeriksaan resource/ownership/department/workflow. Policy manifest tidak boleh menafsirkan controller tanpa permission sebagai bypass jika JWT/self/resource checks memang dimaksudkan; test harus menguji service/resource policy secara terarah di suite yang relevan.
- Frontend navigation dan component permissions pada `apps/web/src/components/dashboard/` mengatur visibility UX. Itu bukan sumber kebenaran route backend dan tidak dapat menemukan metadata decorator yang hilang.
- Perubahan F-01 sampai F-07 tidak mengubah guard semantik. F-01 membuat guard Auth benar-benar dapat dipakai; F-03/F-06/F-07 menambahkan policy eksplisit di endpoint yang sebelumnya menjadi temuan; F-05 adalah frontend; F-02/F-04 mempertahankan endpoint decorators dan resource/service checks. Tidak tampak konflik source yang mengharuskan perubahan policy tersebut untuk F-08.

## Root Cause dan Risiko

### Root cause

Guard yang tidak menemukan metadata memperlakukan kondisi itu sebagai “guard ini tidak punya policy untuk diterapkan”. Karena metadata kosong juga diperlukan bagi route yang memang hanya membutuhkan JWT, hanya role, atau hanya permission, guard tidak dapat menyimpulkan bahwa handler lupa diberi decorator. Tidak ada marker eksplisit seperti `PUBLIC`, `JWT_SELF_SERVICE`, atau klasifikasi policy endpoint yang bisa dipakai audit otomatis.

### Skenario risiko

1. Handler sensitif baru ditambahkan ke controller dengan `PermissionsGuard`, tetapi decorator `@RequirePermissions` lupa. JWT masih mungkin diperlukan, tetapi semua user terautentikasi dapat melewati guard permission dan hanya pemeriksaan service yang tersisa.
2. Handler dengan `RolesGuard` terlupa `@RequireRoles` dan tidak memiliki permission/resource policy lain. User terautentikasi dari role mana pun dapat mencapai service.
3. Decorator ditulis tanpa argumen (`@RequirePermissions()` atau `@RequireRoles()`) dan tampak sebagai policy di source, tetapi array kosong tetap lolos. Pemeriksaan keberadaan metadata saja akan melewatkan regresi ini.
4. Sebaliknya, mengganti `return true` generik dengan deny akan merusak route yang valid: auth self-service JWT-only, endpoint permission-only, `DashboardController` role-only, public/login/token challenge, dan public registration.

JWT-only route masih mengautentikasi user jika `JwtAuthGuard` terpasang. F-08 tidak berarti route tanpa permission otomatis anonim. Dampak keamanan bergantung pada policy yang seharusnya untuk handler itu, serta pemeriksaan resource/service yang ada.

## Role dan Multiple Roles

- Role baseline tidak menentukan secara otomatis apakah endpoint perlu permission. Endpoint role-only tetap harus diterima bila role yang disepakati terpenuhi.
- `RolesGuard` menggunakan OR antar-role yang diminta (`some`), termasuk role sekunder pengguna. Test kelengkapan harus memakai metadata Nest effective yang sama, termasuk override method terhadap class; jangan menyamakan multiple-role dengan kebutuhan semua role.
- `PermissionService` menggabungkan permission seluruh `UserRole`, sementara `hasAllPermissions` mensyaratkan setiap permission yang diminta. Ini tidak boleh diubah oleh F-08.
- User dengan role+permission sekunder harus dinilai dari policy route aktual. Keberadaan permission saja tidak menghapus allowlist role bila route menetapkan keduanya.
- Frontend F-05/F-07 boleh menyembunyikan menu/aksi berdasarkan roles dan permissions, tetapi direct request tetap harus ditolak oleh backend bila policy route mengharuskannya.

## Rekomendasi Implementasi Paling Aman

1. **Jangan mengubah default return guard secara global.** Kedua guard bersifat opsional per route dan route yang hanya memakai salah satunya adalah bagian dari desain saat ini. Default-deny akan mencampur autentikasi, role, permission, dan public/challenge policy serta merusak pengecualian sah.
2. **Tambahkan arsitektur test route-policy completeness** yang menemukan seluruh controller dan seluruh method dengan Nest route metadata pada runtime testing module. Bandingkan setiap handler dengan manifest policy yang eksplisit dan gagal bila route baru tidak terdaftar.
3. Manifest mengklasifikasikan kebijakan minimal: `PUBLIC`, `PUBLIC_THROTTLED`, `CHALLENGE_TOKEN`, `JWT_SELF_SERVICE`, `JWT_ROLE_ONLY`, `JWT_PERMISSION_ONLY`, `JWT_ROLE_AND_PERMISSION`, atau `JWT_PERMISSION_AND_RESOURCE_POLICY`. Setiap pengecualian public/challenge/self-service menyimpan alasan dan sumber validasi credential/scope.
4. Untuk route dengan role/permission, test membaca effective metadata handler+class melalui `Reflector.getAllAndOverride`; pastikan metadata array tidak kosong dan nilai cocok dengan manifest. Jangan mensyaratkan role dan permission sekaligus bila source policy hanya menetapkan salah satunya.
5. Untuk class-level guard seperti Users/Departments/DocumentTypes, verifikasi semua handler mewarisi guard yang benar atau menyatakan override. Perubahan method decorator tidak boleh menghilangkan class policy tanpa keputusan eksplisit.
6. Untuk route `JWT_SELF_SERVICE`/`JWT_PERMISSION_AND_RESOURCE_POLICY`, test route metadata dilengkapi test layanan yang membuktikan subject/resource scope. Manifest bukan pengganti ownership, department, sharing, assignment, workflow state, atau working-copy validation.
7. Pertahankan `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard`, `RequireRoles`, `RequirePermissions`, permission catalog, baseline, dan seluruh business checks. Tambah smoke behavior tests untuk contoh dari tiap kategori policy, dan pertahankan test F-01/F-03/F-06/F-07 sebagai regresi.
8. Tinjau manifest bersama setiap perubahan route controller. Tidak perlu mengubah API, UI, DTO, RBAC, schema, atau database untuk menerapkan test guardrail ini.

## Test yang Diperlukan

### Policy completeness / metadata

- Temukan semua controller dan route handler terdaftar; test gagal ketika route baru belum memiliki entry policy manifest.
- Pastikan setiap manifest entry cocok tepat dengan satu route (tidak ada stale/duplikat entry).
- Evaluasi metadata efektif handler dan class untuk role/permission; tolak array kosong dan route yang seharusnya protected tetapi guard/decorator hilang.
- Pastikan kategori `PUBLIC`, `PUBLIC_THROTTLED`, dan `CHALLENGE_TOKEN` punya alasan serta credential/throttle yang diharapkan; pastikan route private/public tidak tertukar.
- Pastikan class guards tidak hilang tanpa override eksplisit dan handler role metadata override sesuai kebijakan yang tercatat.

### Behavior / regresi

- Anonymous `GET /auth/me`, endpoint self-service JWT, dashboard overview, dokumen, user admin, approvals, audit dan administration tetap mendapat 401 saat JwtAuthGuard diwajibkan.
- Role-only Dashboard dan `auth/admin-check`: role sesuai lolos; role lain mendapat 403; tidak ada permission wajib yang ditambahkan.
- Permission-only `auth/audit-check`: permission yang sesuai lolos; tanpa permission mendapat 403; role tambahan tidak diwajibkan.
- Role+permission route: role cocok tanpa permission ditolak; permission cocok tanpa role di-allowlist ditolak; user multi-role dengan kombinasi efektif yang disetujui lolos.
- Public login/registration dan token/challenge flow tetap berfungsi tanpa JWT sesuai manifest; throttle/expiry/validity test menjaga pembatasan masing-masing.
- Representative resource route tetap menolak owner/department/share/assignment/version/working-copy scope yang tidak valid setelah guard policy lolos.
- F-03 monitoring, F-06 workflow options vs admin departments, dan F-07 lookup/upload department options tetap mempunyai metadata serta response/access contract yang sudah disepakati.

Test yang hanya memeriksa nama guard di metadata tidak cukup; completeness test harus menemukan route baru dan memeriksa policy efektif, sedangkan behavior test membuktikan request melewati guard/service yang nyata.

## Batas Audit

Pemeriksaan dilakukan statis terhadap semua keluarga `@Controller` yang ditemukan di `apps/api/src` dan route decorator, metadata guard, guards, `AppModule`, permission service, catalog/baseline, DTO, service checks terkait, dan frontend authorization. Tidak ada request runtime, test, build, query database, seed, reconcile, migration, atau perubahan konfigurasi yang dijalankan. Tidak ada kode diubah. Kesimpulan mengenai controller route didasarkan pada source saat ini dan bukan verifikasi runtime deployment.

F-02 PostgreSQL nyata dan mapping permission database aktif untuk F-03/F-04/F-07 tetap tertunda sesuai status remediation. F-08 tidak mengubah atau menguji ulang temuan tersebut.

