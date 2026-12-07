# EDW Phase 2C — F-07 Remediation

Tanggal: 4 Desember 2026
Status: source-level remediation selesai; permission mapping database aktif belum diverifikasi.

## Root Cause

F-07 mencakup tiga masalah. `GET /users/departments` hanya dibatasi role sementara dipakai untuk dua capability berbeda (administrasi User Management dan upload dokumen). Frontend juga mempercayai snapshot profile di `sessionStorage` saat restore dan tidak menyegarkan roles/permissions setelah refresh token. Terakhir, beberapa kontrol User Management tidak mengikuti permission endpoint backend.

## Perubahan Policy dan Implementasi

### Department lookup

- `GET /users/departments` tetap di bawah role class `IT_SUPERADMIN` dan sekarang meminta `user.read`, sesuai daftar User Management dan endpoint roles/list.
- `GET /users/document-upload-departments` adalah lookup terpisah bagi `IT_SUPERADMIN`/`DOCUMENT_CONTROL`, meminta `document.upload`, dan hanya memasok pilihan department untuk unggahan dokumen lintas department.
- Keduanya mengembalikan department aktif dengan field minimum `id`, `code`, `name`. Tidak ada perubahan schema, permission catalog, baseline, data database, ataupun validasi authorization upload utama.
- Document Workspace memakai endpoint upload options. User Management tetap memakai endpoint admin/user lookup. Endpoint F-06 `/departments/workflow-options` tetap khusus workflow dan tidak berubah.

### Profile/session synchronization

- Startup dengan access/refresh token melakukan pemuatan `/auth/me` sebelum menampilkan Dashboard. Snapshot tersimpan hanya dipakai untuk alur wajib ganti password dan dihapus bila shape-nya tidak valid.
- Refresh sukses merotasi token lalu memuat profile terkini sebelum protected request diulang. Concurrent refresh dan profile sync dikoaleskan.
- Profile dari server disimpan pada state App dan `sessionStorage`; DashboardLayout menggunakan profile prop tersebut tanpa salinan `currentUser` yang stale. Update profile dari halaman diteruskan kembali ke App/storage.
- Expiry/invalid profile membersihkan token dan profile. Gangguan jaringan mempertahankan layar sync dengan opsi retry; 403 tidak dianggap sebagai session expiry.
- Axios protected request menggunakan interceptor untuk melewati shared refresh/profile-sync flow. Endpoint public dikecualikan.

### User Management visibility

- Menu Users mengikuti role IT dan `user.read`.
- Add User memerlukan `user.create`; detail/list dan pilihan filter hanya dirender/dimuat bila `user.read` ada.
- Edit informasi memerlukan `user.update`; assignment role memerlukan `user.role.assign`; activate/deactivate memerlukan `user.status.manage`; resend activation memerlukan `user.activation.manage`.
- Backend guard dan business authorization tidak diubah; visibility tetap hanya lapisan UX.

## File yang Berubah

- `apps/api/src/users/users.controller.ts`
- `apps/api/src/users/users.service.ts`
- `apps/api/test/users-department-lookups.spec.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/services/api.ts`
- `apps/web/src/components/DashboardLayout.tsx`
- `apps/web/src/components/dashboard/dashboard.navigation.ts`
- `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`
- `apps/web/src/components/dashboard/user-management/UserManagement.tsx`
- `apps/web/src/components/dashboard/user-management/UserDetail.tsx`
- `apps/web/src/components/dashboard/user-management/UserEdit.tsx`
- `apps/api/test/frontend-session-sync.spec.ts`
- `apps/api/test/frontend-navigation-policy.spec.ts`
- `docs/architecture/EDW_PHASE_2C_REMEDIATION_STATUS.md`

## Hasil Validasi

- `frontend-session-sync.spec.ts`, `frontend-navigation-policy.spec.ts`, dan `users-department-lookups.spec.ts`: **15 test lulus**.
- Frontend `tsc -b` dan Vite production build: **lulus**. Vite melaporkan satu chunk JavaScript melebihi 500 kB setelah minify; tidak terkait authorization.
- Backend `tsc --noEmit -p tsconfig.build.json` dan Nest build: **lulus**.
- `departments-authorization.e2e-spec.ts` dicoba sebagai regression F-06, tetapi keempat test tidak dapat membuka localhost pada sandbox (`connect EACCES 127.0.0.1`). Suite tidak diklaim lulus.
- `git diff --check`: dijalankan untuk perubahan ini.

## Risiko dan Verifikasi Tertunda

- Mapping permission aktif `user.read` untuk IT_SUPERADMIN dan `document.upload` untuk IT_SUPERADMIN/DOCUMENT_CONTROL belum diverifikasi terhadap database aktif. Perubahan source tidak mengubah mapping tersebut.
- Tes profile/session menguji helper client dan policy komponen, bukan deployment atau kondisi IdP/database nyata.
- Pemanggil Axios diretry melalui adapter Request/Response agar menggunakan shared session flow; validasi interaksi tiap service Axios dengan backend live tetap diperlukan.
- E2E berbasis localhost untuk department endpoints terhalang sandbox; jalankan di lingkungan test yang mengizinkan loopback sebelum release sign-off.
- F-08 belum dikerjakan. F-02 PostgreSQL nyata dan verifikasi mapping aktif F-03/F-04 tetap tertunda sesuai status keseluruhan.

Tidak ada seed, reconcile, migration, perubahan database, atau perubahan F-08 dalam remediation ini.

