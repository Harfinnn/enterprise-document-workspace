# EDW Phase 2C — F-06 Audit dan Remediation Plan

Tanggal: 4 Desember 2026
Status: audit read-only; belum diremediasi

## Ringkasan

Root cause F-06 masih ada: `GET /departments` adalah list endpoint tetapi meminta `approval.workflow.manage`, sementara detail memakai `department.read`. `approval.workflow.manage` juga dipakai Master Workflow frontend untuk mendapatkan pilihan department. Mengganti permission list secara langsung akan memutus alur workflow DOCUMENT_CONTROL yang tidak memiliki `department.read` di baseline.

F-06 bukan perbaikan aman satu decorator. Endpoint collection melayani Department Management dan Workflow Master, mengembalikan data berbeda kebutuhan, dan F-05 menampilkan aksi admin kepada DOCUMENT_CONTROL yang backend tetap tolak. Tidak ada source, baseline, database, seed, reconcile, atau migration yang diubah/dijalankan.

## Temuan dan Bukti

Laporan audit awal mencatat F-06 sebagai mismatch permission pada daftar Departments (Severity LOW) dan meminta kebijakan list dikonfirmasi sebelum menyamakan permission.

### F-06.1 — Permission workflow digunakan untuk list department

- Catalog mendefinisikan `approval.workflow.manage` sebagai “Mengelola approval workflow template” di `apps/api/prisma/rbac-baseline.ts:149`; `department.read` sebagai “Melihat departemen” di `:272`.
- Baseline IT_SUPERADMIN memiliki `approval.workflow.manage` dan seluruh permission `department.*` (`rbac-baseline.ts:481,496-501`). DOCUMENT_CONTROL memiliki `approval.workflow.manage` (`:567`) tetapi tidak memiliki `department.read` atau department CRUD pada blok rolenya (`:527-579`). MANAGEMENT, DEPARTMENT_HEAD, dan USER tidak memiliki kedua permission tersebut (`:582-658`).
- `DepartmentsController` memasang `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard` dan role class IT_SUPERADMIN (`apps/api/src/departments/departments.controller.ts:38-40`). Handler list mengganti role menjadi IT_SUPERADMIN/DOCUMENT_CONTROL serta meminta `approval.workflow.manage` (`:52-62`). Detail menggunakan `department.read` (`:69-72`).
- `RolesGuard` memilih metadata handler di atas metadata class (`apps/api/src/auth/guards/roles.guard.ts:20-48`); `PermissionsGuard` memeriksa permission lewat `PermissionService.hasAllPermissions` (`apps/api/src/auth/guards/permissions.guard.ts:23-59`).
- `DepartmentsService.findAll()` tidak menambah role/policy sendiri. Ia membaca seluruh department yang cocok dengan filter, mengembalikan `_count.users`, `_count.documents`, dan summary total/active/inactive (`apps/api/src/departments/departments.service.ts:29-103`).

**Perilaku saat ini:** role IT_SUPERADMIN dan DOCUMENT_CONTROL dengan `approval.workflow.manage` lolos list. MANAGEMENT/DEPARTMENT_HEAD/USER ditolak oleh role dan/atau permission. Role custom dengan permission saja tetap ditolak karena role allowlist IT/DC. Detail memerlukan IT_SUPERADMIN karena role class dan `department.read`.

**Dampak keamanan:** tidak ada bypass guard yang ditemukan. Ada over-coupling semantik: izin konfigurasi workflow memberikan akses ke department directory beserta jumlah user/dokumen dan status. Sebaliknya, `department.read` tidak memberi akses collection list. Severity LOW dari audit awal masih sesuai selama allowlist role tetap IT/DC; perlu evaluasi ulang bila role allowlist atau data response diperluas.

### F-06.2 — Satu route collection melayani dua use case

- Department Management memanggil `GET /departments` untuk list, filter, pagination, status, dan counts (`apps/web/src/components/dashboard/department-management/department-management.service.ts:24-42`; `DepartmentManagement.tsx:401-425`).
- Master Workflow juga mengambil data department melalui `getAllPages('/departments')` (`apps/web/src/components/dashboard/approvals/master-workflow.service.ts:67-71,74-88`), meminta status ACTIVE dan page size 100.
- Workflow form hanya menggunakan `id`, `code`, dan `name` sebagai pilihan department (`apps/web/src/components/dashboard/approvals/components/WorkflowFormModal.tsx:173-174`). Counts dan summary collection tidak dibutuhkan untuk use case itu.

**Perilaku yang seharusnya:** directory administration dan lookup pilihan workflow memiliki permission serta response sesuai kebutuhan masing-masing. Mengganti permission endpoint bersama menjadi `department.read` akan menolak DOCUMENT_CONTROL pada pemuatan master workflow karena role baseline itu tidak memiliki permission tersebut.

### F-06.3 — Menu F-05 membuka halaman dengan aksi yang tidak diizinkan

- F-05 menetapkan Departments nav untuk IT_SUPERADMIN/DOCUMENT_CONTROL plus `approval.workflow.manage` (`apps/web/src/components/dashboard/dashboard.navigation.ts:63-69`). Baseline DOCUMENT_CONTROL memenuhi kondisi itu.
- `DepartmentManagement` menampilkan tombol Tambah tanpa permission gate (`apps/web/src/components/dashboard/department-management/DepartmentManagement.tsx:266-276`) dan tombol Edit/status untuk setiap baris (`:448-469`).
- `POST /departments`, `PATCH /departments/:id`, dan `PATCH /departments/:id/status` mewarisi role class IT_SUPERADMIN serta meminta `department.create` atau `department.update` (`apps/api/src/departments/departments.controller.ts:75-107`). DOCUMENT_CONTROL tidak memiliki role/permission CRUD tersebut pada baseline, jadi request ditolak.
- `GET /departments/:id` juga mewarisi role class IT_SUPERADMIN dan meminta `department.read` (`DepartmentsController:69-72`); DOCUMENT_CONTROL tidak dapat memanggilnya. Web `getDepartmentDetail()` ada (`department-management.service.ts:46-54`) tetapi tidak ditemukan pemakai aktif di UI yang diperiksa.

**Dampak:** DC dapat melihat list melalui izin workflow, lalu melihat aksi admin yang berakhir 403. Ini ketidakselarasan UI/operasional, bukan bukti bypass backend. Jika DC hanya perlu memilih department untuk workflow, halaman admin terlalu luas bagi use case itu.

## Permission Catalog dan Baseline

| Permission | Makna source | IT_SUPERADMIN | DOCUMENT_CONTROL | Role system lain | Pemakaian yang ditemukan |
| --- | --- | --- | --- | --- | --- |
| `approval.workflow.manage` | Mengelola approval workflow template | Ya | Ya | Tidak | 6 route approval workflow; `GET /departments`; workflow master data client |
| `department.read` | Melihat departemen | Ya | Tidak | Tidak | `GET /departments/:id`; tidak dipakai untuk collection |
| `department.create` | Membuat departemen | Ya | Tidak | Tidak | `POST /departments` |
| `department.update` | Memperbarui departemen | Ya | Tidak | Tidak | `PATCH /departments/:id`, status |
| `department.delete` | Menghapus departemen | Ya | Tidak | Tidak | Tidak ditemukan route DELETE |
| `department.member.manage` | Mengelola anggota departemen | Ya | Tidak | Tidak | Tidak ditemukan pemakaian di controller/service Departments |
| `department.head.assign` | Menetapkan kepala departemen | Ya | Tidak | Tidak | Tidak ditemukan pemakaian di controller/service Departments |

`seed.ts` dan `reconcile-rbac.ts` mengimpor `PERMISSION_CATALOG` serta `SYSTEM_ROLES` dari `rbac-baseline.ts`; tidak tampak baseline Departments kedua. Seeder/reconcile/database tidak dijalankan atau diperiksa secara operasional.

## Dampak per Role dan Multiple Roles

- **IT_SUPERADMIN:** baseline mencakup workflow manage, department read, dan CRUD; dapat melewati route saat ini.
- **DOCUMENT_CONTROL:** baseline mencakup workflow manage, tetapi tidak department read/CRUD. Bisa membuka list dan workflow editor, tidak bisa detail atau mutasi directory.
- **MANAGEMENT, DEPARTMENT_HEAD, USER:** tidak memiliki permission list maupun role yang diizinkan untuk route collection.
- **Role custom:** `approval.workflow.manage` saja tidak cukup karena RolesGuard tetap membatasi list ke IT/DC. Detail masih terikat IT pada metadata class.
- **Multi-role:** permission disatukan dari seluruh role oleh `PermissionService.getUserPermissions()`; RolesGuard menerima salah satu role yang diizinkan. Role sekunder IT/DC bisa meloloskan route jika actor juga memiliki permission yang diminta. F-05 navigation juga mengevaluasi seluruh role, sehingga role DC sekunder dapat membuka menu Department Management yang aksi di dalamnya tidak berhak dijalankan.

## Interaksi dengan F-01 sampai F-05

- F-01 guard wiring tidak tampak regresi; Departments tetap memasang JWT, roles, dan permission guards.
- F-02 version-level sharing tidak terkait.
- F-03 monitoring tidak terkait langsung; mapping `organizational-insights.read` masih menunggu verifikasi aktif.
- F-04 permission sharing tidak terkait; mapping `document.share` masih menunggu verifikasi aktif.
- F-05 adalah konflik relevan: menu Department Control terlihat karena role+`approval.workflow.manage`, tetapi DepartmentManagement merender tombol create/edit/status yang tidak didukung backend. Tidak ada pelonggaran guard/service API.

## Rekomendasi Perbaikan Paling Aman

1. **Pisahkan directory read dari workflow options.** Jadikan `GET /departments` sebagai directory/admin list dengan `department.read`. Buat endpoint opsi workflow khusus, misalnya `GET /departments/workflow-options`, tetap dengan role IT_SUPERADMIN/DOCUMENT_CONTROL dan `approval.workflow.manage`; kembalikan hanya department aktif dengan `id`, `code`, `name`. Alihkan `getWorkflowMasterData()` ke endpoint opsi itu. Ini mempertahankan workflow DC tanpa memberi counts/summary directory yang tidak diperlukan.
2. **Jangan memberi semua role permission read/CRUD.** IT_SUPERADMIN sudah memiliki `department.read`. Pertahankan halaman Department Management untuk IT saja kecuali bisnis secara eksplisit memilih read-only access bagi DC. Jika DC memerlukan directory penuh, berikan hanya `department.read` pada baseline DOCUMENT_CONTROL dan sembunyikan seluruh aksi CRUD bagi actor tanpa `department.create`/`department.update`; evaluasi pula apakah response counts tepat untuk DC.
3. **Pertahankan CRUD terpisah.** Jangan memberi department.create/update/delete ke DC sekadar agar tombol UI bekerja. Tidak ada route DELETE saat ini; tentukan lifecycle `department.delete`, `department.member.manage`, dan `department.head.assign` secara terpisah sebelum menghubungkan permission catalog tersebut.
4. **Selaraskan frontend setelah keputusan policy.** Directory nav harus mengikuti `department.read` dan role directory yang disepakati. Master Workflow tetap memerlukan `approval.workflow.manage`. Tombol create/edit/status harus mengikuti permission yang sesuai; backend tetap sumber enforcement.
5. **Verifikasi mapping aktif secara terpisah.** Source baseline tidak membuktikan RolePermission database aktif. Jangan seed/reconcile tanpa persetujuan operasional.

Rekomendasi utama adalah endpoint workflow options terpisah, supaya makna `approval.workflow.manage` tetap tepat dan response directory tidak diberikan hanya karena workflow editor memerlukan tiga field. Rencana ini dapat mempertahankan akses master workflow DOCUMENT_CONTROL tanpa memperluas CRUD department.

## Test yang Perlu Ditambahkan saat Implementasi

- Collection directory: anonymous 401; role tak diizinkan 403 walau punya permission; IT_SUPERADMIN dengan `department.read` lolos; tanpa permission ditolak. Jika DC disetujui untuk full read, uji khusus hak read-only dan fields response.
- Workflow options: IT_SUPERADMIN/DOCUMENT_CONTROL dengan `approval.workflow.manage` berhasil; role/permission lain ditolak; hanya department aktif dan field minimum dikembalikan; Workflow Master masih dapat menyimpan scope department tertentu.
- Detail/CRUD: `department.read` untuk detail; `department.create` untuk create; `department.update` untuk edit/status; DC tidak dapat mutasi hanya karena punya workflow permission; tidak ada akses DELETE tersirat.
- UI matrix: IT melihat directory dan aksi sesuai permission; DC tetap memakai workflow options dan tidak melihat aksi Department Management yang tak bisa dijalankan; user multi-role mengikuti union role+permission yang sama.
- Regression integration/e2e: metadata role method-over-class, permission multi-role, output counts/scope, front end Departments menu, dan Workflow Master dropdown berjalan sesuai policy yang dipilih.

## Batas Audit

Audit ini statis/read-only. Tidak ada test/build, query database, perubahan source/config, seed, reconcile, migration, atau perubahan database yang dijalankan. Mapping permission aktif belum diketahui. F-06 belum diremediasi; F-07 dan F-08 tidak dikerjakan.
