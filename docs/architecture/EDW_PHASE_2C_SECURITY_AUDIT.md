# EDW Phase 2C — Authorization & Security Regression Audit

**Tanggal pemeriksaan:** 2026-12-04  
**Jenis pemeriksaan:** static source review  
**Perubahan aplikasi/database:** tidak dilakukan  
**PostgreSQL concurrency test:** ditunda sesuai instruksi Phase 2C; bukan prasyarat audit ini.

## 1. Executive Summary

Review statis mencakup seluruh controller HTTP di `apps/api/src`, decorator/guard yang digunakan oleh controller, serta titik otorisasi resource utama di Document, Working Copy, Approval, Role Management, Auth, dan frontend navigation/action yang terkait. Temuan paling penting:

1. **HIGH — AuthModule tidak menyediakan `JwtAuthGuard`**, walaupun banyak route Auth memasangnya. Tidak ada global JWT guard sebagai fallback. Metadata tersebut karena itu tidak menjamin autentikasi dijalankan pada route-route itu; paling tidak route yang dereference `user.id` berpotensi gagal sebagai 500, dan interceptor upload dapat memproses payload anonim sampai batas 5 MB sebelum method dijalankan.
2. **HIGH — document share dengan cakupan satu versi melebar menjadi akses seluruh dokumen.** Penerima share versi dapat lolos `assertCanAccessDocument()` karena filter share hanya menguji penerima dan `revokedAt`, tanpa membatasi `documentVersionId`; detail dan download berikutnya memuat versi lain juga.
3. **MEDIUM — tiga endpoint monitoring tidak memiliki `@RequirePermissions`;** `PermissionsGuard` mengizinkan handler tanpa metadata. Service membatasi akses dengan role `MANAGEMENT`, sehingga ini bukan akses anonim, tetapi kebijakan tidak permission-based dan tidak konsisten dengan guard contract.
4. **MEDIUM — permission pada operasi share memakai `document.read`**, walaupun permission `document.share` tersedia. Ini melemahkan pemisahan capability; service role checks masih membatasi sebagian aksi.
5. **MEDIUM — beberapa mismatch frontend/backend** membuat kontrol/menu tidak konsisten. Backend tetap menjadi enforcement point untuk request API, jadi mismatch yang terkonfirmasi adalah availability/UX atau indikasi policy drift, bukan bukti bypass backend.

Tidak ditemukan bukti statis bahwa perubahan Phase 2B pada Role Management menghapus pemeriksaan permission atau transaksi anti-lockout yang terlihat pada source yang diperiksa. Mapping permission database aktif tidak diverifikasi. Tidak dilakukan request runtime, test suite, build, query database, seed, reconcile, atau migration.

## 2. Metode dan Batas Cakupan

Pemeriksaan dilakukan dengan membaca deklarasi route dan guard seluruh controller, melakukan pencarian decorator permission/role pada handler, lalu menelusuri service untuk otorisasi resource dan jalur mutasi yang berisiko. Tidak ada file aplikasi yang diubah. Laporan ini adalah audit statis source pada workspace saat pemeriksaan; bukan bukti konfigurasi database, deployment, proxy, atau perilaku runtime.

Seluruh controller berikut masuk inventaris:

| Modul | Controller dan kelompok endpoint yang diperiksa | Ringkasan statis |
|---|---|---|
| Root | `AppController`: `GET /` | Public health/hello route. |
| Authentication | `AuthController`: login, refresh, me/profile, admin/audit checks, logout, email/WhatsApp diagnostics, password reset, activation, email/phone verification | Public token/challenge flows dan self-service routes; temuan guard registration F-01. |
| Users | `UsersController`: list/create/detail, roles/departments lookup, update, role assignment, status, activation resend | Controller-level JWT/role/permission guards; satu lookup departments role-only. |
| Registration | `RegistrationController`: public registration; admin list/detail/approve/reject | Admin routes memiliki JWT, role, permission metadata. |
| Departments | `DepartmentsController`: list/detail/create/update/status | Guards aktif; list memakai `approval.workflow.manage`, bukan `department.read`. |
| Document Types | `DocumentTypesController`: list/detail/create/update/status | JWT, roles, permissions dan permission spesifik. |
| Access Control | `AccessControlController`: organizational insights dan role/permission CRUD/assignment | Guard lengkap; insights memakai role `MANAGEMENT` plus permission. Role-management handlers memakai permission metadata. |
| Documents | `DocumentsController`: comparison/version management, monitoring, upload/revision/list/detail, sharing, edit locks, Working Copies, download/preview, obsolete | JWT dan permission guard controller-wide; temuan F-02 sampai F-04. |
| Approvals | `ApprovalsController`: workflow CRUD/status, inbox/detail/history, submit, approve/return/reject/rollback | JWT, roles, permissions; service memeriksa assignment, department, status dan state workflow. |
| Dashboard | `DashboardController`: overview | JWT dan IT role guard; tidak ada permission decorator pada route overview. |
| Audit | `AuditController`: statistics/list/detail | JWT, role dan `audit.read`. |

### File lintas modul yang ditelusuri

- `apps/api/src/app.module.ts`, `auth/auth.module.ts`, `auth/guards/*`, `auth/strategies/jwt.strategy.ts`, `authorization/services/permission.service.ts`.
- `documents/documents.service.ts` untuk document access, share, download, compare/version management, monitoring, lock dan working copy flow.
- `approvals/approvals.service.ts` untuk submit dan keputusan workflow; `users/users.service.ts` dan access-control service untuk user/RBAC mutation.
- Schema Prisma untuk relasi User/Role/Permission, DocumentShare/DocumentVersion.
- Frontend dashboard navigation/layout, DocumentWorkspace, VersionManagement, dan DocumentComparison untuk role/permission gating.

### Batas yang belum diverifikasi

- Role/permission assignment aktual, status akun, department, shares, approval assignment dan data dokumen pada PostgreSQL aktif.
- Eksekusi runtime tiap endpoint, seluruh kombinasi multi-role/permission, proxy/middleware deployment, serta seluruh branch internal service yang tidak berhubungan langsung dengan akses.
- PostgreSQL concurrency, lock contention, transaksi audit pada database nyata, dan audit record persistence.
- UI seluruh modul di setiap responsive state. Pemeriksaan frontend terbatas pada navigation/layout dan kontrol dokumen yang cocok dengan temuan backend.

## 3. Temuan

### F-01 — Auth JWT guard tidak terdaftar di AuthModule

**Severity: HIGH**  
**Status: ROLE_HARDCODED / guard wiring**

`AuthController` memasang `JwtAuthGuard` di banyak handler, tetapi `AuthModule.providers` hanya mendaftarkan `AuthService`, `JwtStrategy`, `RolesGuard`, `PermissionsGuard`, dan service lain. `JwtAuthGuard` tidak ada di provider list. `AppModule` hanya memasang `ThrottlerGuard` secara global, bukan JWT guard.

**Bukti:** [auth.module.ts:39-51](../../apps/api/src/auth/auth.module.ts#L39), [auth.controller.ts:115-132](../../apps/api/src/auth/auth.controller.ts#L115), [auth.controller.ts:168-180](../../apps/api/src/auth/auth.controller.ts#L168), [auth.controller.ts:352-354](../../apps/api/src/auth/auth.controller.ts#L352), [auth.controller.ts:435-491](../../apps/api/src/auth/auth.controller.ts#L435), [app.module.ts:72-80](../../apps/api/src/app.module.ts#L72).

**Dampak:** route `me`, profile, dan route self-service menyatakan perlu JWT tetapi guard tidak dijamin resolve/berjalan. Handler yang menggunakan `user.id` kemungkinan gagal kemudian, sehingga bukti ini tidak serta-merta menunjukkan data terbaca anonim. Namun `POST /auth/profile/photo` memasang multipart interceptor dengan batas file 5 MB; tanpa guard yang berjalan, request anonim dapat mencapai pemrosesan upload sebelum dereference user. Admin/test handler juga tidak mempunyai fallback global auth; hasil final bergantung pada guard role yang tersedia dan apakah request sudah berisi user.

**Rekomendasi:** daftarkan guard yang dipakai controller di module yang tepat atau ekspor melalui module auth bersama secara eksplisit. Tambahkan e2e test anonim pada semua kelompok route Auth yang berlabel JWT (me, profile/photo, phone, verification send, admin/test). Verifikasi status 401 dan pastikan interceptor tidak memproses upload untuk request tanpa token.

### F-02 — Share per versi berubah menjadi akses tingkat dokumen

**Severity: HIGH**  
**Status: RESOURCE_POLICY**

Endpoint share menargetkan `:versionId`; service menyimpan `documentVersionId` saat membuat share dan query list/revoke share juga memfilter versi. Namun `assertCanAccessDocument()` mengizinkan akses jika ada share aktif untuk dokumen/penerima tanpa memeriksa versi. `findOne()` lalu memuat seluruh versi dokumen. `getVersionFile()` menerima versi apa pun milik dokumen setelah pemeriksaan akses tingkat dokumen yang sama.

**Bukti:** [documents.controller.ts:296-314](../../apps/api/src/documents/documents.controller.ts#L296), [documents.service.ts:3605-3630](../../apps/api/src/documents/documents.service.ts#L3605), [schema.prisma:293-309](../../apps/api/prisma/schema.prisma#L293), [documents.service.ts:3839-3907](../../apps/api/src/documents/documents.service.ts#L3839), [documents.service.ts:2854-2870](../../apps/api/src/documents/documents.service.ts#L2854), [documents.service.ts:4093-4147](../../apps/api/src/documents/documents.service.ts#L4093).

**Dampak:** penerima yang hanya diberi satu versi berpotensi memperoleh metadata, nama file, checksum dan storage key seluruh versi, serta mengunduh versi lain dengan `document.read`. Ini melampaui cakupan yang direpresentasikan route/schema share per-version.

**Rekomendasi:** tetapkan secara eksplisit apakah share memang per versi atau seluruh dokumen. Jika per versi, semua jalur baca/detail/download/preview/compare yang memakai share harus memeriksa versi yang tepat (termasuk versi yang diminta); detail harus memfilter versi yang boleh dilihat. Tambahkan test: share versi A tidak memberikan akses ke versi B, termasuk detail dan download, serta revoked share tidak berlaku.

### F-03 — Endpoint Document Monitoring tidak memiliki permission decorator

**Severity: MEDIUM**  
**Status: PERMISSION_MISSING / ROLE_HARDCODED**

Tiga endpoint `GET /documents/monitoring/statistics`, `/monitoring/departments`, dan `/monitoring` tidak mencantumkan `@RequirePermissions`. `PermissionsGuard` melewatkan handler jika metadata kosong. Service memeriksa user aktif dan role hardcoded `MANAGEMENT`, sehingga akses dibatasi role tetapi tidak pada permission capability.

**Bukti:** [documents.controller.ts:85-127](../../apps/api/src/documents/documents.controller.ts#L85), [permissions.guard.ts:20-32](../../apps/api/src/auth/guards/permissions.guard.ts#L20), [documents.service.ts:3118-3145](../../apps/api/src/documents/documents.service.ts#L3118), [documents.service.ts:3152](../../apps/api/src/documents/documents.service.ts#L3152), [documents.service.ts:3224](../../apps/api/src/documents/documents.service.ts#L3224), [documents.service.ts:3282](../../apps/api/src/documents/documents.service.ts#L3282).

**Dampak:** assignment permission tidak dapat mencabut akses monitoring dari role `MANAGEMENT`; pengendali akses efektif adalah string role di service. Query parameter `departmentId`, `workspaceType`, status dan pencarian divalidasi/diterapkan oleh service, tetapi bukan pengganti permission.

**Rekomendasi:** tetapkan permission monitoring yang sesuai dan letakkan decorator pada tiga route; pertahankan pemeriksaan resource/scope service. Tambahkan test user MANAGEMENT tanpa permission ditolak, user dengan role dan permission sesuai diterima, dan manipulasi query tidak memperluas scope.

### F-04 — Operasi sharing dilindungi `document.read`, bukan capability share

**Severity: MEDIUM**  
**Status: FRONTEND_MISMATCH / permission policy mismatch**

Route create/list/revoke/share-all menggunakan `@RequirePermissions('document.read')`. Katalog baseline memiliki `document.share`. Service juga membatasi pengelolaan share dengan pemeriksaan role/document access; karena itu temuan ini menunjukkan pemetaan permission yang terlalu luas/keliru dan bukan bukti semua pemilik `document.read` dapat mengubah share.

**Bukti:** [documents.controller.ts:296-297](../../apps/api/src/documents/documents.controller.ts#L296), [documents.controller.ts:342-359](../../apps/api/src/documents/documents.controller.ts#L342), [documents.controller.ts:384-405](../../apps/api/src/documents/documents.controller.ts#L384), [rbac-baseline.ts:49](../../apps/api/prisma/rbac-baseline.ts#L49), service `assertCanManageDocumentShares` dipanggil pada [documents.service.ts:3543](../../apps/api/src/documents/documents.service.ts#L3543).

**Dampak:** pemegang `document.read` lolos lapisan permission guard; pembatasan mutasi bergantung pada role/service. Ini mengaburkan policy dan dapat menyebabkan perluasan tak sengaja bila pemeriksaan service diubah.

**Rekomendasi:** setelah memeriksa kebijakan penerima yang dimaksud, gunakan permission share pada route share. Tambahkan test bahwa `document.read` saja tidak bisa share/revoke, dan permission share tanpa akses dokumen juga tetap ditolak.

### F-05 — Frontend navigation/action tidak sejalan dengan kebijakan backend

**Severity: MEDIUM**  
**Status: FRONTEND_MISMATCH**

- Version Management di DocumentWorkspace hanya ditampilkan untuk `DOCUMENT_CONTROL` atau `DEPARTMENT_HEAD` plus `document.version.read`; IT_SUPERADMIN dikecualikan meskipun service allowlist membolehkan tiga role dan endpoint tetap meminta permission.
- `DocumentComparison` nav membatasi role ke Document Control, sementara service membolehkan IT_SUPERADMIN, DOCUMENT_CONTROL, DEPARTMENT_HEAD dan component memeriksa `document.version.read`.
- `dashboard.navigation.ts` menampilkan Overview tanpa role/permission gate, sedangkan API hanya menerima IT_SUPERADMIN. Audit menu hanya IT meski backend juga menerima Document Control; daftar Departments hanya IT sedangkan list API menerima IT/DC.
- `DashboardLayout` memilih satu role utama untuk membangun menu; akun multi-role bisa kehilangan menu yang sesuai role sekundernya.

**Bukti:** [DocumentWorkspace.tsx:1318-1326](../../apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx#L1318), [DocumentWorkspace.tsx:2293-2317](../../apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx#L2293), [documents.service.ts:4161-4182](../../apps/api/src/documents/documents.service.ts#L4161), [DocumentComparison.tsx:42-47](../../apps/web/src/components/dashboard/document-comparison/DocumentComparison.tsx#L42), [dashboard.navigation.ts:65-105](../../apps/web/src/components/dashboard/dashboard.navigation.ts#L65), [dashboard.navigation.ts:187-220](../../apps/web/src/components/dashboard/dashboard.navigation.ts#L187), [dashboard.controller.ts:15-24](../../apps/api/src/dashboard/dashboard.controller.ts#L15), [departments.controller.ts:52-54](../../apps/api/src/departments/departments.controller.ts#L52), [DashboardLayout.tsx:45-55](../../apps/web/src/components/DashboardLayout.tsx#L45).

**Dampak:** role berizin dapat tidak menemukan fitur di UI; beberapa role dapat melihat menu yang kemudian ditolak API. Frontend tidak menjadi akses bypass karena endpoint tetap melakukan guard/service checks.

**Rekomendasi:** gunakan role dan permission dari policy yang sama untuk visibility UI, termasuk seluruh role yang disetujui; test menu/action matrix per role, permission, dan kombinasi multi-role. API tetap sumber keputusan akhir.

### F-06 — Department list memakai permission workflow yang tidak sesuai

**Severity: LOW**  
**Status: FRONTEND_MISMATCH / permission policy mismatch**

`GET /departments` mengharuskan role IT/DC dan `approval.workflow.manage`, padahal operation-nya membaca daftar department; endpoint detail menggunakan `department.read`. Ini dapat menolak user yang sah membaca department tanpa hak mengelola workflow, atau memperluas semantik workflow permission.

**Bukti:** [departments.controller.ts:52-54](../../apps/api/src/departments/departments.controller.ts#L52), [departments.controller.ts:69-70](../../apps/api/src/departments/departments.controller.ts#L69).

**Rekomendasi:** konfirmasi kebijakan daftar department dan samakan permission dengan capability yang benar; buat regression test untuk list dan detail.

### F-07 — Endpoint lookup department Users tidak meminta permission

**Severity: LOW**  
**Status: PERMISSION_MISSING**

`GET /users/departments` mengganti role metadata class dengan IT_SUPERADMIN/DOCUMENT_CONTROL tetapi tidak memiliki `@RequirePermissions`. Karena `PermissionsGuard` membolehkan handler tanpa metadata, role tersebut dapat membaca semua department aktif tanpa permission khusus.

**Bukti:** [users.controller.ts:31-34](../../apps/api/src/users/users.controller.ts#L31), [users.controller.ts:82-88](../../apps/api/src/users/users.controller.ts#L82), [permissions.guard.ts:25-32](../../apps/api/src/auth/guards/permissions.guard.ts#L25).

**Dampak:** pengendalian berbasis role saja dan tidak dapat dikendalikan melalui Permission Management. Dampak data terbatas pada lookup department aktif menurut service.

**Rekomendasi:** putuskan apakah lookup ini sengaja role-only; jika seharusnya permission-based, beri permission read yang tepat dan uji role tanpa permission.

### F-08 — Guards mengizinkan handler tanpa metadata

**Severity: LOW (design guardrail; terkait F-03 dan F-07)**  
**Status: PERMISSION_MISSING**

`RolesGuard` maupun `PermissionsGuard` mengembalikan `true` bila tidak menemukan metadata. Perilaku ini wajar untuk route public/permission-agnostic dan tidak dapat diganti global tanpa mengganggu endpoint tersebut, namun menyebabkan decorator yang terlupa menjadi tidak terlindungi oleh guard yang bersangkutan.

**Bukti:** [roles.guard.ts:19-28](../../apps/api/src/auth/guards/roles.guard.ts#L19), [permissions.guard.ts:20-32](../../apps/api/src/auth/guards/permissions.guard.ts#L20). Contoh route sensitif tanpa permission: F-03; contoh route role-only: F-07 dan Dashboard overview.

**Rekomendasi:** jangan mengubah behavior guard secara luas sebelum inventaris public/self-service selesai. Tambahkan test arsitektur yang mengharuskan setiap route non-public menyatakan policy (role, permission, atau dokumentasi pengecualian) dan menguji request tanpa credential.

## 4. Area yang Diperiksa tanpa Temuan Bypass Terbukti

- **Permission service dan JWT:** `PermissionsGuard` memakai `hasAllPermissions`, sedangkan `JwtStrategy` memuat user aktif beserta role saat request; perubahan role/permission tidak hanya bergantung pada klaim lama token. Tidak diverifikasi terhadap database aktif.
- **Role Management / Phase 2B:** controller access-control memakai permission untuk create/read/assign/update/delete role. Source audit anti-lockout dan transaksi RolePermission/UserRole tidak diuji ulang terhadap PostgreSQL nyata. Tidak ditemukan alasan untuk menjalankan seed/reconcile.
- **Document read/resource scope:** `assertCanAccessDocument` memeriksa user aktif dan membatasi personal ownership, department, global sharing atau direct share; IT_SUPERADMIN/DOCUMENT_CONTROL punya enterprise scope. Temuan F-02 adalah pengecualian karena direct share tidak dibatasi versi.
- **Working Copy / locks:** endpoint memakai JWT dan `document.update`; service yang ditelusuri mengikat operasi pada dokumen, department, working-copy owner/creator, edit lock, status dan workflow/publish constraints. Tidak ada bypass spesifik yang dapat dibuktikan pada pemeriksaan statis ini. Uji runtime lintas role dan race kondisi masih diperlukan.
- **Approval Workflow:** submit memiliki `DEPARTMENT_HEAD` role dan `approval.submit`; approve/return/reject/rollback memiliki permission masing-masing. Service memeriksa assignment/current step, department/specific department, status/state request dan menulis `ApprovalActionLog` di transaksi perubahan.
- **Audit logging:** endpoint baca audit dibatasi role dan `audit.read`. Namun ketahanan audit end-to-end tidak diverifikasi dengan DB nyata; kegagalan sink audit/logging pada semua jalur bisnis tidak diuji.
- **Authentication public flows:** login, refresh, reset, activation/verification dan pendaftaran publik memakai token/challenge flows dan throttling; review ini tidak melakukan abuse/rate-limit runtime test.

## 5. Daftar Test yang Perlu Ditambahkan

1. E2E Auth: tanpa bearer token, semua route berlabel `JwtAuthGuard` menghasilkan 401; multipart upload tidak mencapai handler/interceptor untuk request anonim.
2. E2E Auth profile: user A tidak dapat membaca/mengubah profile/photo/phone milik user B (route harus mengambil subject dari token, bukan input body).
3. Document shares: share version A tidak memberi akses baca/detail/download/preview untuk version B; revocation menutup akses; query ID/version yang dimanipulasi tetap dibatasi `documentId`.
4. Document Monitoring: MANAGEMENT tanpa permission ditolak; MANAGEMENT dengan permission lolos; role lain ditolak; variasi `departmentId`, `workspaceType`, classification dan pagination tidak keluar dari scope.
5. Share permission: `document.read` saja ditolak pada mutasi share; akses dokumen dan capability share sama-sama diwajibkan.
6. Version Management/Compare: tiap role yang disepakati diuji dengan/ tanpa `document.version.read`; dokumen di luar ownership/department/share ditolak; cross-document version IDs ditolak.
7. Frontend policy matrix: menu dan tombol per role/permission, terutama IT_SUPERADMIN untuk Version Management, tiga role Compare, role sekunder multi-role, Dashboard/Audit/Departments.
8. Department lookup/list: role yang diizinkan tapi tidak punya permission tidak menerima route yang diputuskan permission-protected; permission list sesuai policy.
9. Guard coverage: test otomatis daftar semua route non-public yang mensyaratkan JWT serta metadata authorization; route public dan self-service dikecualikan dengan alasan eksplisit.
10. Working Copy: non-creator, user beda department, stale/expired lock, wrong copy/document ID, status tidak valid, approval/publish replay dan race submit tidak dapat membaca/mengubah/publish.
11. Approval: non-assignee, department lain, stale step, terminal state dan replay approve/reject/rollback ditolak; action log tercatat atomik dengan perubahan status.
12. Audit persistence: uji bahwa kegagalan tulis audit untuk operasi yang diwajibkan tidak menghasilkan mutasi sukses tanpa audit; validasi terpisah untuk denial Anti-Lockout.
13. Role Permission: permission dicabut setelah JWT diterbitkan lalu request berikutnya harus ditolak; role/permission multi-role mengevaluasi all-required permission sesuai `hasAllPermissions`.

## 6. Prioritas Perbaikan

1. **P0 — F-02:** putuskan dan tegakkan cakupan share per versi di seluruh read/download/detail path; ini berpotensi mengekspos versi dokumen yang tidak dibagikan.
2. **P1 — F-01:** wiring `JwtAuthGuard` pada AuthModule dan tambah e2e anonymous checks, terutama route upload/profile.
3. **P1 — F-03:** tetapkan permission untuk monitoring dan pertahankan filter/scope resource pada service.
4. **P2 — F-04:** pisahkan capability baca dan share pada permission decorator.
5. **P2 — F-05:** samakan visibility menu/tombol dengan role+permission backend yang disetujui.
6. **P3 — F-06/F-07:** rapikan permission list Departments dan Users department lookup sesuai kebijakan data lookup.
7. **P3 — F-08:** tambahkan guard-coverage test; jangan mengubah guard default sampai semua route public/role-only sudah dimodelkan.
8. Jalankan suite e2e/runtime, lalu PostgreSQL concurrency integration test Phase 2B pada test database terisolasi saat tersedia. Pekerjaan ini tidak dilakukan pada audit Phase 2C.

## 7. Kesimpulan Cakupan

Audit statis atas seluruh keluarga controller endpoint backend telah dilakukan dan route policy dicatat per modul di atas. Temuan signifikan F-01 sampai F-08 dapat ditindaklanjuti dari source. Area layanan/resource paling relevan (document access/share/version, working copies, approval transitions, RBAC mutation) juga ditelusuri. Audit ini **tidak menyatakan validasi runtime atau verifikasi seluruh deployment/database selesai**; konfigurasi permission aktual dan perilaku concurrency tetap belum diketahui. Tidak ada perubahan kode atau database.
