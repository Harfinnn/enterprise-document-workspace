# Final Fix Approval History MANAGEMENT + DOCUMENT_CONTROL

## Root cause

Endpoint `GET /api/approvals/management-history` yang tersedia sebelumnya hanya mengambil tahap `MANAGEMENT`. Akibatnya, tindakan tahap `DOCUMENT_CONTROL` tidak masuk respons yang dipakai panel Keputusan Terbaru MANAGEMENT, walaupun tindakan itu bagian dari alur approval dokumen yang sama.

## Query baru dan authorization

Endpoint kini mencari role berdasarkan `Role.code` untuk `MANAGEMENT` dan `DOCUMENT_CONTROL` pada setiap request. ID role didapat dari database; tidak ada UUID role hardcode. Query mencakup semua `ApprovalRequest` yang memiliki action log dan tahap dengan salah satu dari dua role tersebut. Query tidak membatasi request revisi, status request, atau `actorUserId`.

Setiap action log dipasangkan ke `ApprovalStepInstance` berdasarkan request dan `fromStepOrder`; hasil hanya dikeluarkan jika tahap itu memiliki `approverRoleId` salah satu dari dua role target. Dengan demikian, tindakan dari role lain tidak tercampur, beberapa tahap dan beberapa action log tetap terpisah, dan role tahap yang benar ikut dikembalikan. Tindakan yang didukung mengikuti enum `ApprovalDecisionAction`, termasuk `APPROVE`, `REJECT`, `RETURN_TO_SUBMITTER`, serta `ROLLBACK_TO_PREVIOUS`.

Daftar dan detail tetap hanya untuk akun aktif ber-role MANAGEMENT dengan permission endpoint yang berlaku. Keduanya menggunakan predicate visibilitas dokumen yang sama; detail memvalidasi ulang visibilitas serta kecocokan role dan tahap untuk action log yang diminta. Tidak ada komentar, actor ID, maupun identitas aktor yang diekspos.

## Perubahan frontend

Panel Keputusan Terbaru MANAGEMENT merender data endpoint yang sama dan mengelompokkan hasil per dokumen pada halaman aktif. Timeline menampilkan semua tindakan response dari DOCUMENT_CONTROL dan MANAGEMENT, dengan nama role, tahap, serta waktu untuk tiap action. Karena dikelompokkan pada halaman tindakan, tindakan berbeda tetap terlihat; status request ikut disertakan pada tiap entri timeline. DOCUMENT_CONTROL tetap menggunakan `recentDecisions` dari Inbox tanpa perubahan query/cakupan.

## Bukti request contoh

Verifikasi database dilakukan dengan SELECT-only untuk request `54db6a95-9d79-4ae1-97ac-68920406d03b`. Request berstatus `APPROVED` dan bertipe revisi. Hasil baca:

| Tahap | Role approver | Status tahap | Action log |
|---:|---|---|---|
| 1 | DOCUMENT_CONTROL | APPROVED | APPROVE |
| 2 | MANAGEMENT | APPROVED | APPROVE |

Kedua action log memiliki `fromStepOrder` yang cocok dengan tahap masing-masing. Dengan query role baru, keduanya masuk respons daftar; frontend mengelompokkannya di kartu dokumen yang sama dan merender keduanya dalam timeline. Query verifikasi hanya memilih status, role, tindakan, urutan tahap, dan timestamp; tidak menampilkan data pribadi.

## File yang diubah

- `apps/api/src/approvals/approvals.service.ts` — lookup dinamis kedua role dan pemetaan action log ke tahap yang cocok pada list/detail.
- `apps/api/test/approvals-management-history.spec.ts` — test cakupan dua role, aktor lain, request final/berjalan, ordinary/revisi, scope dokumen, detail, dan eksklusi role lain.
- `apps/web/src/components/dashboard/approvals/ApprovalInbox.tsx` — timeline lintas role dan pengelompokan kartu per dokumen.
- `apps/api/test/frontend-navigation-policy.spec.ts` — cek panel, fetch, dan timeline UI.
- `docs/architecture/EDW_APPROVAL_HISTORY_MANAGEMENT_DC_FIX.md` — laporan ini.

## Hasil pengujian

- Vitest: **3 test files lulus, 36 tests lulus**.
- Backend TypeScript check: lulus.
- Backend build: lulus.
- Frontend TypeScript check: lulus.
- Frontend build: lulus; Vite memberi peringatan ukuran bundle JavaScript di atas 500 kB.
- Prettier check: lulus.
- `git diff --check`: lulus; hanya ada peringatan line ending pada file workspace lain yang sebelumnya berubah.

Tidak diperlukan migration. Tidak ada perubahan database, seed, RBAC reconcile, permission baseline, workflow, maupun data approval.
