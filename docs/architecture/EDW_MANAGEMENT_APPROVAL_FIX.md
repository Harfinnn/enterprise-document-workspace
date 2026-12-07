# EDW — Fix Approval Role Validation untuk Document Revision

## Root cause

`ApprovalsService.approveStep()` sebelumnya mewajibkan role `DOCUMENT_CONTROL` pada setiap tahap request revisi, selain role yang cocok dengan tahap aktif. Akibatnya, pengguna MANAGEMENT-only ditolak pada tahap revisi yang `approverRoleId`-nya MANAGEMENT. Request contoh dan workflow snapshot telah diverifikasi pada audit sebelumnya; implementasi ini tidak mengubah workflow atau snapshot tersebut.

## Perubahan validasi

Validasi role dalam `approveStep()` sekarang hanya mencari kecocokan `role.id === currentStep.approverRoleId` pada seluruh `user.userRoles`, untuk request biasa maupun revisi. Pemeriksaan endpoint `approval.execute` tetap terpisah di controller dan tidak menggantikan validasi role tahap.

Pemeriksaan akun aktif, status request, status tahap aktif, Working Copy, assigned approver, department scope, penerbitan versi revisi, dan audit log tidak diubah. Perubahan hanya berlaku pada `approveStep()`; validasi method reject/return/rollback tidak diubah.

## File yang diubah

- `apps/api/src/approvals/approvals.service.ts` — hapus syarat tambahan `DOCUMENT_CONTROL` pada validasi role di `approveStep()`.
- `apps/api/test/approvals-approve-step.spec.ts` — tambah 10 tes untuk approver revisi/biasa, multi-role, status, Working Copy, publikasi, assigned user, dan department scope.
- `docs/architecture/EDW_MANAGEMENT_APPROVAL_FIX.md` — laporan implementasi dan validasi ini.

## Test dan validasi

- `vitest run test/approvals-approve-step.spec.ts`: **10 lulus**.
- `vitest run --config ./vitest.config.e2e.ts test/approval-workflow-department-scope.e2e-spec.ts`: **2 lulus**.
- `vitest run test/master-workflow-master-data.spec.ts`: **6 lulus**.
- Backend TypeScript check dengan `tsconfig.build.json`: **lulus**.
- Backend build (`nest build`): **lulus**.
- Prettier pada tes baru: **lulus**. Prettier check atas keseluruhan `approvals.service.ts` dan dua tes lama melaporkan format file penuh yang tidak sesuai; tidak dilakukan pemformatan massal agar perubahan tetap terbatas.
- `git diff --check`: **lulus**; Git hanya melaporkan peringatan normalisasi line ending pada file lain yang sudah berubah di workspace.

## Dampak

Approval biasa tetap hanya dapat dilakukan oleh pengguna yang memegang role ID pada `approverRoleId` tahap aktif. Approval revisi kini mengikuti aturan yang sama: MANAGEMENT dapat menyetujui tahap MANAGEMENT dan DOCUMENT_CONTROL dapat menyetujui tahap DOCUMENT_CONTROL. Memegang role berbeda saja tetap menghasilkan Forbidden.

Validasi status dan proteksi publikasi revisi tetap berjalan setelah pemeriksaan role. Tes mengonfirmasi Working Copy yang tidak valid tetap ditolak dan approval revisi final dengan Working Copy valid meneruskan proses publikasi serta audit.

## Database

Tidak ada perubahan database, migration, seed, RBAC reconcile, konfigurasi workflow, maupun snapshot request yang dijalankan atau dilakukan.
