# Implementasi Role-Based Approval History MANAGEMENT

## Ringkasan

Approval Inbox MANAGEMENT sekarang memiliki tab **Menunggu Persetujuan** dan **Riwayat Persetujuan**. Riwayat menyajikan setiap tindakan yang terkait tahap dengan `approverRoleId` role `MANAGEMENT`, termasuk tindakan aktor MANAGEMENT lain. Data tidak dibatasi oleh aktor yang sedang login. Action log dipasangkan ke tahap berdasarkan `fromStepOrder`, sehingga beberapa tahap MANAGEMENT dalam satu request dan beberapa tindakan pada tahap yang sama tetap menjadi baris riwayat yang berbeda.

## Endpoint

Endpoint khusus baru:

- `GET /api/approvals/management-history` — daftar tindakan; mendukung `page`, `limit` (maksimum 100), `search`, `action`, dan `status`.
- `GET /api/approvals/management-history/:actionLogId` — detail terbatas untuk satu action log.

Kedua endpoint membutuhkan permission `workflow.history.read` dan role `MANAGEMENT` melalui guard controller. Service mengulang pemeriksaan akun aktif dan role MANAGEMENT, sehingga akses juga ditolak bila dipanggil di luar jalur UI. Route policy manifest memuat role, permission, guard, dan resource policy yang sama.

## Query dan authorization

Role MANAGEMENT dicari berdasarkan `Role.code = 'MANAGEMENT'`; ID diambil dari database saat request diproses dan tidak di-hardcode. Query mengambil request yang memiliki tahap dengan `approverRoleId` tersebut dan action logs. Hasil dibentuk dari log yang `fromStepOrder`-nya cocok dengan tahap MANAGEMENT pada request tersebut. Log dari tahap role lain dikeluarkan; setiap log cocok menjadi satu baris hasil agar beberapa tindakan tidak digabung atau terduplikasi karena join ke beberapa tahap.

Tahap MANAGEMENT yang belum pernah mendapat tindakan tidak menghasilkan baris karena tidak ada action log yang merujuk tahap tersebut. Tindakan yang tersedia dalam enum `ApprovalDecisionAction` diterima, termasuk `APPROVE`, `REJECT`, `RETURN_TO_SUBMITTER`, dan `ROLLBACK_TO_PREVIOUS`. Filter status berlaku pada status request. Baris memuat status request, tanggal tindakan, informasi tahap, nomor dan judul dokumen. Komentar, identitas aktor, dan metadata audit tidak diambil atau dikembalikan.

Pembatasan dokumen menggunakan predicate visibilitas yang sama dengan `DocumentsService.assertCanAccessDocument`: dokumen personal milik pengguna, dokumen departemennya, dokumen yang dibagikan global, audience grant versi, atau share langsung; dokumen terhapus tidak disertakan. Detail menjalankan pemeriksaan role dan visibilitas dokumen secara independen serta memastikan action log benar-benar terkait tahap MANAGEMENT. ID yang tidak dapat diakses menghasilkan Not Found.

Pagination diterapkan pada baris tindakan sesudah query dan pencocokan tahap; urutan terbaru berdasarkan waktu tindakan. Implementasi ini mempertahankan setiap action log dan menghindari duplikasi akibat beberapa tahap. Untuk riwayat sangat besar, query saat ini memuat seluruh request yang cocok sebelum memotong halaman, sehingga optimasi pagination database dapat diperlukan bila volume meningkat.

## Perubahan UI

- MANAGEMENT hanya melihat tab riwayat jika role MANAGEMENT dan permission `workflow.history.read` tersedia pada session.
- Tab **Menunggu Persetujuan** tetap menggunakan endpoint `/approvals/inbox` dan mempertahankan tampilan serta aksi sebelumnya.
- Tab **Riwayat Persetujuan** mengambil endpoint khusus management-history, dengan pencarian nomor/judul, filter tindakan, pagination, indikator loading, empty state, error, dan retry.
- Tiap baris menampilkan nomor/judul dokumen, tindakan, waktu, status request, dan tahap. Detail memakai endpoint detail history dan hanya menampilkan field yang diperlukan.
- DOCUMENT_CONTROL tidak melihat tab history baru. Inbox dan panel Keputusan Terbaru sebelumnya tetap mengikuti respons backend yang sama.

## File yang diubah

- `apps/api/src/approvals/approvals.controller.ts` — dua endpoint dengan role dan permission guard.
- `apps/api/src/approvals/approvals.service.ts` — lookup role dinamis, daftar/detail history, filter/paginasi, pairing action log dengan tahap.
- `apps/api/src/documents/documents.service.ts` — predicate visibilitas dokumen reusable yang konsisten dengan pemeriksaan detail dokumen.
- `apps/api/src/authorization/route-policy-manifest.ts` — policy untuk endpoint baru.
- `apps/web/src/components/DashboardLayout.tsx` — kirim role dan permission ke Approval Inbox.
- `apps/web/src/components/dashboard/approvals/ApprovalInbox.tsx` — tab dan UI history MANAGEMENT.
- `apps/api/test/approvals-management-history.spec.ts` — unit test endpoint service dan cakupan filtering.
- `apps/api/test/authorization-policy-completeness.spec.ts` — jumlah route yang diharapkan setelah penambahan dua endpoint.
- `apps/api/test/frontend-navigation-policy.spec.ts` — verifikasi tab MANAGEMENT dan perilaku tab role lain.

## Validasi

- Test API terkait history, `approveStep`, route policy, dan render/navigation frontend: **4 test files lulus, 40 tests lulus**.
- Backend TypeScript check: lulus.
- Backend build: lulus.
- Frontend build: lulus. Vite tetap memberi peringatan bundle JavaScript >500 kB; build selesai berhasil.
- Prettier check untuk file terkait: lulus.
- `git diff --check`: lulus; hanya menampilkan peringatan line ending pada file workspace lain yang telah berubah.

Test history mencakup tindakan aktor lain, tidak membatasi ke aktor saat ini, tahap pending tanpa tindakan, APPROVE/REJECT/RETURN, pemisahan role lain, beberapa tahap MANAGEMENT, filter dan pagination per action, pemeriksaan visibility pada daftar/detail, non-MANAGEMENT, dan validasi detail independen.

## Dampak, migration, dan database

DOCUMENT_CONTROL, DEPARTMENT_HEAD, dan USER tidak memperoleh endpoint ini karena route mensyaratkan role MANAGEMENT dan service memvalidasi ulang. Endpoint Review Requests lama tidak berubah. Tidak diperlukan migration karena hanya memakai tabel dan enum yang sudah ada. Tidak ada database, data approval, workflow, snapshot, seed, atau permission baseline yang diubah.
