# EDW Phase 2C — Remediation Status Inventory

**Pembaruan status/source:** 2026-12-04 (setelah remediation F-08)
**Mode:** status remediation source; tidak termasuk pemeriksaan database aktif
**Database/seed/reconcile/migration:** tidak dijalankan
**Validasi F-07:** test terarah 16/16 lulus; backend/frontend TypeScript dan build lulus. E2E localhost tertunda karena sandbox EACCES.

## Ringkasan Status

| ID | Severity | Status setelah pemeriksaan source | Catatan utama |
|---|---|---|---|
| F-01 | HIGH | **SELESAI pada source; runtime Auth e2e tersedia** | Guard kini terdaftar pada AuthModule; route private memakai guard per-handler dan route public tidak mendapat global JWT guard. |
| F-02 | HIGH | **SELESAI pada source dan regression test service/controller; DB belum terverifikasi** | Hak versi dibatasi saat detail/history/download/preview/compare dan sumber Working Copy diakses. Test memakai Prisma mock, bukan database nyata. |
| F-03 | MEDIUM | **SELESAI pada source dan monitoring e2e; mapping DB belum terverifikasi** | Ketiga route memasang `organizational-insights.read`; role Management tetap membatasi monitoring organisasi. |
| F-04 | MEDIUM | **SELESAI pada source dan regression test; mapping DB belum diverifikasi** | Enam endpoint sharing meminta `document.share`; baseline USER dan pembatasan pemilik/penerima personal satu department diterapkan. Mapping aktif belum otomatis berubah. |
| F-05 | MEDIUM | **SELESAI pada source dan component-level tests** | Navigation, Overview cards, dan Version Management visibility kini memeriksa seluruh role dan permission sesuai backend source. |
| F-06 | LOW | **SELESAI PADA SOURCE; test terarah ditambahkan** | Endpoint administrasi memakai `department.read`; editor workflow memakai endpoint khusus dengan `approval.workflow.manage` dan response minimum. |
| F-07 | LOW | **SELESAI pada source; test terarah lulus** | Lookup departemen User Management memakai `user.read`; upload options memakai endpoint terpisah dengan `document.upload` dan role IT/DC. Profile dihidrasi ulang saat startup/refresh; UI User Management digate per permission. |
| F-08 | LOW (guardrail) | **SELESAI pada source sebagai route-policy inventory dan regression test** | Test menemukan seluruh 184 route dari graph AppModule dan membandingkan policy metadata efektif, guard, throttling, klasifikasi, dan pengecualian dengan manifest eksplisit. Behavior guard tidak diubah. Rekonsiliasi 2026-12-28 memulihkan test dan melengkapi 13 route yang belum tercatat di manifest. |

F-01 sampai F-08 telah diperiksa terhadap source dan test yang tersedia. Status `SELESAI` berlaku pada implementasi source; status ini tidak menyatakan bahwa mapping permission database aktif sudah sama.

## Status F-01 — AuthModule JwtAuthGuard

**Root cause awal:** `AuthController` memasang `JwtAuthGuard`, tetapi `AuthModule` tidak menyediakan class guard dan tidak ada global JWT guard sebagai fallback.

**Status source:** selesai. `JwtAuthGuard` sekarang terdaftar di `AuthModule.providers` bersama `JwtStrategy`, `RolesGuard`, dan `PermissionsGuard`. `AuthController` tetap menerapkan guard per-handler pada profile/self-service dan privileged endpoints. Public login, refresh, logout berbasis refresh token, reset-password, activation, verification, dan registration tidak memperoleh guard global.

**Bukti:** [auth.module.ts:18-59](../../apps/api/src/auth/auth.module.ts#L18), [auth.controller.ts:89-116](../../apps/api/src/auth/auth.controller.ts#L89), [auth.controller.ts:192-209](../../apps/api/src/auth/auth.controller.ts#L192), [auth.controller.ts:295-416](../../apps/api/src/auth/auth.controller.ts#L295), [registration.controller.ts:32-60](../../apps/api/src/registration/registration.controller.ts#L32), [app.module.ts:74-80](../../apps/api/src/app.module.ts#L74).

**Test yang tersedia:** `apps/api/test/auth-authentication.e2e-spec.ts` menguji anonim ditolak pada `/auth/me` dan upload foto, token valid, serta login/refresh/activation/password recovery/public registration. Test menggunakan test JWT strategy dan service provider mock; suite menegaskan wiring/route behavior tanpa memverifikasi config produksi.

**Regresi/konflik:** tidak tampak konflik dengan route public karena guard lokal, bukan global. Perluas test coverage ke seluruh private handler (phone, send-verification, change-password, admin-check, audit-check, diagnostics) sebelum menganggap semua jalur Auth telah diuji secara runtime.

## Status F-02 — Document Version Sharing

**Root cause awal:** pemeriksaan tingkat dokumen menerima direct share, tetapi detail dan file version tidak mengecek bahwa versi yang diminta memang dibagikan.

**Status source:** selesai pada source. `assertCanAccessDocument()` membedakan akses penuh dari akses shell dokumen. `assertCanAccessDocumentVersion()` memeriksa Share All atau direct share untuk versi target jika user tidak memiliki akses dokumen penuh. `findOne()`, `getVersionManagement()`, dan `getComparisonVersions()` memfilter versi. Download dan preview berbagi `getVersionFile()`; compare memeriksa kedua version ID; create Working Copy/Temporary Working Copy memeriksa versi sumber.

Owner, user dalam department yang sama, IT_SUPERADMIN/Document Control, document-wide global share, dan legacy direct share tanpa `documentVersionId` tetap mendapat cakupan dokumen penuh. Share All versi memberi akses ke shell dokumen, tetapi list/detail/file tetap membatasi versi. Working Copy file retrieval tetap creator-bound.

**Bukti:** [documents.service.ts:3847-3979](../../apps/api/src/documents/documents.service.ts#L3847), [documents.service.ts:1123](../../apps/api/src/documents/documents.service.ts#L1123), [documents.service.ts:2184](../../apps/api/src/documents/documents.service.ts#L2184), [documents.service.ts:2856-2857](../../apps/api/src/documents/documents.service.ts#L2856), [documents.service.ts:4162-4234](../../apps/api/src/documents/documents.service.ts#L4162), [documents.service.ts:4347-4451](../../apps/api/src/documents/documents.service.ts#L4347), [documents.service.ts:4484-4524](../../apps/api/src/documents/documents.service.ts#L4484), [documents.controller.ts:877-920](../../apps/api/src/documents/documents.controller.ts#L877).

**Test yang tersedia:** `apps/api/test/documents-version-access.spec.ts` memiliki skenario detail, history/comparison list, manipulated version ID untuk download dan preview, no access, owner, Share All, dan sumber Working Copy yang tidak dibagikan. Test menjalankan service/controller dengan Prisma mock; belum ada PostgreSQL-backed e2e. Mapping data shares aktif dan perilaku query pada database nyata belum diverifikasi.

**Regresi/konflik:** jalur read menggunakan scope versi yang sama dan permission decorators `document.read`/`document.version.read` tetap berlaku. Tidak terlihat penghapusan ownership, department, approval, atau Document Control policy. Risiko tersisa adalah validasi relation filter Prisma terhadap data aktif dan regresi pada data legacy share nullable.

## Status F-03 — Monitoring Authorization

**Root cause awal:** ketiga handler tidak memiliki permission metadata; PermissionsGuard melewatkan handler tanpa metadata, sementara service hanya memeriksa role MANAGEMENT.

**Status source:** selesai pada route policy. `GET /documents/monitoring/statistics`, `GET /documents/monitoring/departments`, dan `GET /documents/monitoring` semuanya meminta `organizational-insights.read`. Catalog sudah menyediakan permission tersebut dan baseline MANAGEMENT memasukkannya. Service tetap menolak non-MANAGEMENT karena endpoints mengembalikan agregat organisasi dan daftar metadata dokumen lintas department. Frontend menu menuntut role MANAGEMENT dan permission.

**Bukti:** [documents.controller.ts:85-109](../../apps/api/src/documents/documents.controller.ts#L85), [documents.service.ts:3123-3153](../../apps/api/src/documents/documents.service.ts#L3123), [rbac-baseline.ts:231-234](../../apps/api/prisma/rbac-baseline.ts#L231), [rbac-baseline.ts:581-592](../../apps/api/prisma/rbac-baseline.ts#L581), [dashboard.navigation.ts:137-142](../../apps/web/src/components/dashboard/dashboard.navigation.ts#L137).

**Test yang tersedia:** `apps/api/test/document-monitoring-authorization.e2e-spec.ts` menguji anonymous, Management tanpa permission, Management dengan permission, dan Department Head dari department lain. Test menggunakan test JWT/permission provider dan fake Prisma. Database aktif belum dicek untuk memastikan Management role benar-benar memiliki permission.

**Regresi/konflik:** untuk Management single-role, role dan permission pada frontend/backend selaras. Mixed-role user dengan Management plus IT/DC dapat memilih primary role lain di `DashboardLayout`, sehingga menu Management dapat tersembunyi; ini dicatat di F-05. Tidak tampak perluasan akses backend.

## Status F-04 — Permission Operasi Sharing

**Severity:** MEDIUM
**Status:** selesai pada source dan regression test; permission mapping aktif belum diverifikasi.

Enam endpoint direct share, recipient lookup, list/revoke, serta Share All memakai `document.share`. Baseline source USER mendapat permission tersebut. Service membatasi USER ke dokumen personal miliknya dan penerima aktif dengan role USER dari department yang sama. IT_SUPERADMIN/DOCUMENT_CONTROL tetap memakai policy existing; Share All tetap role-restricted pada service. Tidak ada pemeriksaan database aktif dan tidak ada seed/reconcile dijalankan.

**Bukti implementasi dan pengujian:** [laporan remediation F-04](EDW_PHASE_2C_F04_REMEDIATION.md); `apps/api/test/document-sharing-policy.spec.ts` dan `apps/api/test/document-sharing-permissions.e2e-spec.ts`.

## Status F-05 — Frontend Authorization Visibility

**Severity:** MEDIUM
**Status:** selesai pada source dan component-level test.

`DashboardLayout`, `DashboardSidebar`, dan Overview cards kini membangun navigation dari seluruh role pengguna dan tetap mensyaratkan semua permission yang tercantum pada item. Overview dibatasi ke IT_SUPERADMIN; Audit Log ke IT/DC plus `audit.read`; Departments ke IT/DC plus permission yang route saat ini minta (`approval.workflow.manage`); Document Comparison ke IT/DC/DEPARTMENT_HEAD plus `document.version.read`. Dua entry point Version Management memakai `VersionManagementGate` untuk tiga role backend plus `document.version.read`. Tidak ada perubahan guard, service policy, ownership, atau resource scope backend.

**Bukti implementasi dan test:** `apps/web/src/components/dashboard/dashboard.navigation.ts`, `apps/web/src/components/DashboardLayout.tsx`, `apps/web/src/components/dashboard/DashboardSidebar.tsx`, `apps/web/src/components/dashboard/DashboardOverview.tsx`, `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`, `apps/web/src/components/dashboard/dashboard.authorization.ts`; component-level SSR tests pada `apps/api/test/frontend-navigation-policy.spec.ts` (**7 test terarah lulus**). Test merender DashboardSidebar, DashboardOverview, dan VersionManagementGate dengan matrix role/permission. Frontend TypeScript/build lulus.

## Status F-06 — Department Administration dan Workflow Options

**Severity:** LOW
**Status:** implementasi source selesai; database aktif tidak diperiksa.

Endpoint administrasi `GET /departments` sekarang menggunakan metadata role IT_SUPERADMIN dari controller dan permission `department.read`. Kontrak list, pagination, counts, dan summary tetap dipertahankan. DOCUMENT_CONTROL tidak dapat mengakses response administrasi hanya karena memiliki `approval.workflow.manage`.

Endpoint baru `GET /departments/workflow-options` memakai JwtAuthGuard, RolesGuard, PermissionsGuard, role IT_SUPERADMIN/DOCUMENT_CONTROL, dan permission `approval.workflow.manage`. Service memilih hanya department aktif dengan `id`, `code`, `name`. Master Workflow memakai endpoint baru; Department Management tetap memakai endpoint administrasi.

`ApprovalsService` tetap memvalidasi `specificDepartmentId` yang dikirim bersama workflow terhadap department aktif di database saat create/update; endpoint pilihan tidak membuat ID request menjadi dipercaya otomatis. Kebijakan konfigurasi workflow lintas-department untuk role workflow manager tidak berubah.

Navigation Departments dibatasi pada IT_SUPERADMIN dengan `department.read`; Master Workflow tetap tersedia untuk Document Control. DepartmentManagement menyembunyikan tombol tambah kecuali IT_SUPERADMIN dengan `department.create`, dan tombol edit/status kecuali IT_SUPERADMIN dengan `department.update`.

**Bukti:** [departments.controller.ts](../../apps/api/src/departments/departments.controller.ts), [departments.service.ts](../../apps/api/src/departments/departments.service.ts), [master-workflow.service.ts](../../apps/web/src/components/dashboard/approvals/master-workflow.service.ts), [dashboard.navigation.ts](../../apps/web/src/components/dashboard/dashboard.navigation.ts), [DepartmentManagement.tsx](../../apps/web/src/components/dashboard/department-management/DepartmentManagement.tsx), [laporan remediation F-06](EDW_PHASE_2C_F06_REMEDIATION.md).

**Test:** `apps/api/test/departments-authorization.e2e-spec.ts`, `apps/api/test/approval-workflow-department-scope.e2e-spec.ts`, dan `apps/api/test/frontend-navigation-policy.spec.ts`. Hasil final dijelaskan pada laporan perubahan saat ini; test memakai mocks dan tidak memverifikasi mapping database aktif.

## Status F-07 — Session Profile dan Department Lookup

**Severity:** LOW
**Status:** selesai pada source dan test terarah; mapping permission database aktif belum diverifikasi.

`GET /users/departments` tetap mengikuti role class `IT_SUPERADMIN` dan kini memerlukan `user.read`. Pemakai Document Workspace memakai endpoint terpisah `GET /users/document-upload-departments`, yang mensyaratkan role `IT_SUPERADMIN` atau `DOCUMENT_CONTROL` dan permission `document.upload`. Kedua endpoint hanya mengembalikan department aktif dengan `id`, `code`, dan `name`.

Frontend memvalidasi bentuk cache `edw_user`, lalu mengambil `/auth/me` saat memulihkan session sebelum menampilkan workspace. Setelah refresh token, profile terbaru juga diambil dan ditulis ke satu state App sebelum protected request diulang. Request concurrent berbagi proses refresh/profile-sync yang sama. Session invalid dibersihkan; kegagalan sementara menahan workspace serta menyediakan retry. DashboardLayout memakai user prop tunggal dan meneruskan perubahan profile ke App/storage.

User Management menu memerlukan role IT dan `user.read`; Add User memerlukan `user.create`; edit informasi, assignment role, status, dan resend activation mengikuti permission endpoint terkait. Lookup options hanya dimuat bila izin terkait ada. Backend guard dan policy service tidak diubah.

**Bukti:** `apps/api/src/users/users.controller.ts`, `apps/api/src/users/users.service.ts`, `apps/web/src/App.tsx`, `apps/web/src/services/api.ts`, `apps/web/src/components/DashboardLayout.tsx`, `apps/web/src/components/dashboard/user-management/`, dan `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`.

**Test terarah:** session sync, navigation/UI policy, serta lookup policy internal: 16/16 lulus. Frontend TypeScript/build dan backend TypeScript/build lulus. Department e2e suite tidak dapat bind localhost di sandbox (`EACCES`) dan tidak diklaim lulus. Mapping permission database aktif tidak diperiksa.

## Status F-08 — Route Policy Completeness Guardrail

**Severity:** LOW (guardrail)
**Status:** selesai pada source dan test completeness terarah. Guard tetap mempertahankan perilaku metadata-optional.

**Root cause:** RolesGuard dan PermissionsGuard mengembalikan `true` saat tidak menemukan metadata. Ini juga diperlukan untuk route public atau route yang hanya memakai satu jenis authorization; tanpa inventaris menyeluruh decorator yang terlupa tidak terdeteksi.

**Bukti:** [roles.guard.ts:20-28](../../apps/api/src/auth/guards/roles.guard.ts#L20), [permissions.guard.ts:24-32](../../apps/api/src/auth/guards/permissions.guard.ts#L24). Root/auth public routes dan handler yang memang memakai satu jenis authorization merupakan pengecualian yang sah; F-07 department lookup sekarang memiliki permission metadata.

**Dampak/skenario:** decorator terlupa pada handler yang seharusnya protected tidak ditolak oleh guard tersebut. Tidak ditemukan bukti bahwa mengubah guards global menjadi default-deny aman untuk route public/role-only saat ini.

**Dependensi:** inventaris setiap route public, role-only, permission-only, dan resource-guarded; terkait F-06/F-07 dan temuan auth/resource sebelumnya.

**Remediation:** Ditambahkan manifest eksplisit dan test yang menelusuri controller dari graph `AppModule`, menemukan setiap HTTP handler, membandingkan route/method dan metadata authorization efektif, memvalidasi klasifikasi eksplisit, serta menolak route hilang, stale, atau duplikat. Cakupan: 20 controller dan 184 route. Rekonsiliasi 2026-12-28 memulihkan test yang hilang dan melengkapi 13 route yang belum tercatat di manifest. Detail dan hasil validasi ada di [laporan F-08](EDW_PHASE_2C_F08_REMEDIATION.md).

## Risiko Tersisa dan Konflik Antar-Temuan

1. **Mapping permission aktif belum diverifikasi.** Termasuk `organizational-insights.read` untuk Management (F-03) dan `document.share` untuk USER, IT_SUPERADMIN, serta DOCUMENT_CONTROL (F-04). Baseline source tidak membuktikan konfigurasi database aktif.
2. **F-02 masih menunggu PostgreSQL nyata.** Test service/controller memakai fake Prisma. Relation filter `shares`, legacy `documentVersionId = null`, revoked shares, dan versi Share All memerlukan integration test terisolasi sebelum deployment sign-off.
3. **F-04 selesai pada source, tetapi mapping aktif belum diverifikasi.** Role USER harus memperoleh `document.share` pada database aktif melalui prosedur terpisah sebelum fitur dapat dipakai di deployment yang belum memetakan permission tersebut.
4. **F-05 menyelaraskan visibility, bukan enforcement backend.** Semua direct request tetap wajib melewati endpoint guards dan service policy; build/test frontend bukan pengganti runtime backend checks.
5. **F-08 selesai sebagai guardrail source-level.** Manifest/test mendeteksi perubahan atau omission route policy pada metadata yang dipindai; test ini tidak mengeksekusi seluruh business/resource policy dan tidak membuktikan mapping database aktif.
6. **Tidak ada perubahan source backend pada remediation F-05.** F-01/F-02/F-03/F-04 policy dan resource access tidak diubah oleh penyesuaian menu.

## Urutan Remediation yang Direkomendasikan

1. **P1 — F-02 deployment verification:** jalankan integration test PostgreSQL pada database test terisolasi untuk versi share, revoked share, dan scope akses sebelum sign-off.
2. **P2 — F-03/F-04 operational verification:** verifikasi mapping permission database aktif memakai query read-only; perubahan mapping hanya melalui prosedur operasional yang disetujui.
3. **P3 — F-07:** selesai pada source; tindak lanjut hanya validasi mapping permission database aktif untuk `user.read` dan `document.upload` pada role deployment, tanpa seed/reconcile oleh remediation ini.
4. **P3 — F-08:** selesai pada source. Pertahankan manifest dalam review perubahan endpoint dan jalankan completeness test di CI.

## Kesimpulan

F-01 sampai F-08 telah diremediasi pada source dan memiliki test coverage yang tercatat pada bagian masing-masing. F-02 tetap menunggu verifikasi PostgreSQL nyata; mapping permission aktif untuk F-03/F-04/F-06 dan capability F-07 belum diverifikasi. F-08 selesai sebagai route-policy completeness guardrail tanpa mengubah perilaku guard. Validasi per fase bersifat terarah; full test suite tidak diklaim. Database, seed, reconcile, dan migration tidak disentuh.





