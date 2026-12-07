# EDW Phase 2C — F-06 Remediation

Tanggal: 4 Desember 2026
Status: implementasi source selesai; validasi terarah lulus

## Root Cause

`GET /departments` melayani dua use case berbeda. Department Management membutuhkan pagination, filter, jumlah user/dokumen, dan ringkasan status. Master Workflow hanya membutuhkan pilihan department `id`, `code`, dan `name`. Sebelum remediation, keduanya menggunakan endpoint yang meminta `approval.workflow.manage`, sehingga permission pengelolaan workflow juga membuka data administrasi department kepada DOCUMENT_CONTROL. F-05 juga menampilkan menu Department Management kepada DOCUMENT_CONTROL, termasuk tombol yang ditolak backend.

## Policy dan Perbedaan Endpoint

| Endpoint | Tujuan | Role backend | Permission | Response |
| --- | --- | --- | --- | --- |
| `GET /departments` | Administrasi directory: pencarian, pagination, jumlah user/dokumen, ringkasan | IT_SUPERADMIN melalui metadata class | `department.read` | Kontrak list, `meta`, `_count`, dan `summary` tetap dipertahankan |
| `GET /departments/workflow-options` | Pilihan department untuk editor workflow | IT_SUPERADMIN atau DOCUMENT_CONTROL | `approval.workflow.manage` | Hanya `{ data: [{ id, code, name }] }` untuk department aktif |

Kedua endpoint tetap dilindungi `JwtAuthGuard`, `RolesGuard`, dan `PermissionsGuard`. Tidak ada permission catalog, baseline, seed, mapping database, atau role lain yang diubah.

Workflow editor memiliki kebijakan konfigurasi lintas-department yang sudah dipakai oleh workflow manager. Endpoint opsi mengembalikan seluruh department aktif yang dapat dijadikan scope template; ia tidak menerima department ID dari client. Saat pembuatan dan perubahan workflow, `ApprovalsService` tetap memvalidasi setiap `specificDepartmentId` terhadap department aktif di database. ID tidak ditemukan atau nonaktif ditolak sebelum template disimpan.

## Perubahan Backend dan Frontend

- `DepartmentsController.findAll()` kini mempertahankan endpoint admin pada role IT_SUPERADMIN dan meminta `department.read`.
- Handler `getWorkflowOptions()` menambahkan route khusus dengan role IT_SUPERADMIN/DOCUMENT_CONTROL dan permission `approval.workflow.manage`.
- `DepartmentsService.getWorkflowOptions()` memilih hanya department aktif dan kolom `id`, `code`, `name`; query tidak mengambil `_count` atau summary.
- `getWorkflowMasterData()` berpindah ke `/departments/workflow-options`. Department Management tetap menggunakan `/departments` dan kontrak response yang sama.
- Navigation Departments kini IT_SUPERADMIN plus `department.read`; Master Workflow tetap dapat diakses role dan permission workflow sebelumnya.
- `DepartmentManagement` menerima roles/permissions pengguna dan menampilkan tombol Tambah hanya untuk IT_SUPERADMIN dengan `department.create`; tombol Edit dan status hanya untuk IT_SUPERADMIN dengan `department.update`.

## Endpoint dan Pemanggil yang Diperiksa

- `GET /departments`, `GET /departments/:id`, `POST /departments`, `PATCH /departments/:id`, `PATCH /departments/:id/status`.
- `GET /departments/workflow-options` (baru).
- Master Workflow sebelumnya menggunakan `getAllPages('/departments')`; sekarang menggunakan endpoint workflow options.
- Department Management tetap menggunakan `getDepartments()` dan endpoint admin.
- Pemanggil daftar department lain yang diperiksa menggunakan `/users/departments` atau endpoint monitoring tersendiri, bukan `GET /departments`.

## Test dan Validasi

Test terarah ditambahkan:

- `apps/api/test/departments-authorization.e2e-spec.ts`: akses Document Control, role/permission rejection, response field minimum, dan pemisahan data admin.
- `apps/api/test/approval-workflow-department-scope.e2e-spec.ts`: department khusus yang tidak aktif/tidak ada ditolak sebelum workflow tersimpan.
- `apps/api/test/frontend-navigation-policy.spec.ts`: menu admin hanya untuk policy directory; tombol create hanya muncul dengan role+permission yang cocok; Master Workflow tetap tersedia untuk DOCUMENT_CONTROL.

Hasil validasi:

- Backend targeted tests: 2 test files, 6 tests passed (department authorization HTTP dan department scope saat create/update workflow).
- Frontend authorization/component test: 1 test file, 8 tests passed.
- Backend `tsc --noEmit -p tsconfig.build.json`: lulus.
- Backend `pnpm run build` (`nest build`): lulus.
- Frontend `pnpm run build` (`tsc -b && vite build`): lulus. Vite mencetak warning chunk JavaScript melebihi 500 kB; build tetap sukses.
- `git diff --check`: hasil dicatat pada laporan akhir task.

Test HTTP memakai JWT dan Prisma/permission mocks; tidak menghubungkan atau mengubah database aktif. Test ini tidak menyatakan PostgreSQL integration terverifikasi.

## Risiko dan Verifikasi Tertunda

- Mapping permission aktif `department.read` untuk IT_SUPERADMIN dan `approval.workflow.manage` untuk IT_SUPERADMIN/DOCUMENT_CONTROL tidak diverifikasi pada database aktif. Source baseline bukan bukti mapping deployment.
- Department Management sekarang membatasi list ke IT_SUPERADMIN sesuai role metadata yang sudah membatasi detail dan mutasi. DOCUMENT_CONTROL mempertahankan kebutuhan workflow melalui endpoint data minimum.
- Validasi workflow scope membuktikan ID department aktif; kebijakan role/per-user yang boleh mengatur scope lintas-department tetap berasal dari permission workflow manager yang telah berlaku dan tidak diperluas di remediation ini.
- F-07 dan F-08 belum dikerjakan. Tidak ada migration, seed, reconcile, atau perubahan database.
