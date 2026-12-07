# EDW Phase 2C — F-05 Remediation: Frontend Authorization Visibility

Tanggal: 4 Desember 2026
Status: selesai pada source frontend; backend policy tidak diubah

## Root Cause

Frontend menggunakan primary role tunggal untuk menghasilkan navigation. Selain `DashboardLayout`, `DashboardSidebar` dan `DashboardOverview` juga memfilter menu sendiri dengan primary role, sehingga fitur dari role sekunder hilang. Beberapa menu tidak menerapkan permission yang diminta backend, Document Comparison hanya terlihat untuk DOCUMENT_CONTROL, dan dua entry point Version Management mengecualikan IT_SUPERADMIN.

## Perubahan

- `getNavigationForUser()` menghitung menu dari seluruh kode role dan permission pengguna. Jika sebuah item memiliki role allowlist, salah satu role harus cocok; seluruh permission yang ditetapkan item tetap wajib ada.
- Overview hanya terlihat untuk IT_SUPERADMIN, sesuai endpoint Overview. Pengguna yang default workspace-nya Overview tetapi tidak berhak diarahkan ke Document Management.
- Audit Log memerlukan IT_SUPERADMIN atau DOCUMENT_CONTROL serta `audit.read`.
- Departments memerlukan IT_SUPERADMIN atau DOCUMENT_CONTROL serta `approval.workflow.manage`, sesuai metadata endpoint source saat ini. Makna permission dan kebijakan API Departments tidak diubah; itu tetap F-06.
- Document Comparison memerlukan salah satu role IT_SUPERADMIN, DOCUMENT_CONTROL, atau DEPARTMENT_HEAD serta `document.version.read`.
- Document Monitoring mempertahankan MANAGEMENT dan `organizational-insights.read`, dan role sekunder MANAGEMENT kini tetap dapat menyediakan menu.
- DashboardSidebar dan kartu Overview memakai seluruh role/permission. DashboardLayout juga menolak pemilihan menu yang tak tersedia melalui link UI, query/history, atau menu tersimpan, dan kembali ke menu yang diizinkan.
- Dua entry point Version Management memakai `VersionManagementGate`, yang hanya merender kontrol untuk IT_SUPERADMIN, DOCUMENT_CONTROL, atau DEPARTMENT_HEAD jika `document.version.read` ada.
- Tidak ada controller, service, guard, permission catalog, baseline, atau database yang diubah.

## Perubahan File

- `apps/web/src/components/dashboard/dashboard.navigation.ts`
- `apps/web/src/components/DashboardLayout.tsx`
- `apps/web/src/components/dashboard/DashboardSidebar.tsx`
- `apps/web/src/components/dashboard/DashboardOverview.tsx`
- `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`
- `apps/web/src/components/dashboard/dashboard.authorization.ts` (baru)
- `apps/api/test/frontend-navigation-policy.spec.ts` (baru; merender komponen frontend dengan runner Vitest yang sudah tersedia)
- `docs/architecture/EDW_PHASE_2C_REMEDIATION_STATUS.md`
- `docs/architecture/EDW_PHASE_2C_F05_REMEDIATION.md` (baru)

Laporan audit awal `EDW_PHASE_2C_F05_REMEDIATION_PLAN.md` dan laporan historis `EDW_PHASE_2C_SECURITY_AUDIT.md` tidak diubah.

## Hasil Pengujian dan Build

- Test komponen/navigation terarah: dari `apps/api`, `pnpm exec vitest run test/frontend-navigation-policy.spec.ts` — **7 test lulus**. Test merender DashboardSidebar, DashboardOverview, dan VersionManagementGate untuk matrix role/permission; juga memeriksa role yang diizinkan, permission hilang, dan role yang tidak diizinkan.
- Frontend TypeScript/build: dari `apps/web`, `pnpm run build` (`tsc -b && vite build`) — **lulus**.
- Build Vite memberi warning ukuran chunk JavaScript minified **742.96 kB**, melewati ambang 500 kB. Build tetap berhasil; warning ini tidak berasal dari kegagalan type check.
- Backend test/build tidak dijalankan karena tidak ada perubahan backend.
- `git diff --check` — lulus.
- Hanya test terarah yang dijalankan; tidak ada klaim bahwa full test suite lulus.

## Risiko dan Verifikasi Tertunda

1. Tidak dilakukan query terhadap database aktif. Mapping `organizational-insights.read` untuk F-03 dan `document.share` untuk F-04 tetap belum diverifikasi; perubahan baseline source F-04 tidak otomatis mengubah mapping aktif.
2. F-02 tetap menunggu verifikasi integration test pada PostgreSQL nyata. Perubahan visibility ini tidak mengganti authorization service/resource-level.
3. `GET /departments` tetap meminta `approval.workflow.manage` sesuai backend saat ini. Perubahan permission semantics berada di F-06 dan tidak dilakukan.
4. Frontend visibility hanya menyaring UI. API tetap sumber enforcement melalui guard dan service policy.
5. F-06 sampai F-08 belum disentuh.
