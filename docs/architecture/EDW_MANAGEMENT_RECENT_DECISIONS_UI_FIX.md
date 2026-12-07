# Fix UI Keputusan Terbaru untuk MANAGEMENT

## Root cause

Riwayat MANAGEMENT sebelumnya berada di tab **Riwayat Persetujuan** terpisah. Effect pemanggilan `GET /approvals/management-history` bergantung pada tab tersebut aktif, sehingga tidak ada request ketika pengguna hanya membuka Approval Inbox. Sementara itu, panel **Keputusan Terbaru** hanya dirender jika `recentDecisions` dari `GET /approvals/inbox` berisi data. Backend Inbox memang mengirim `recentDecisions` untuk DOCUMENT_CONTROL, bukan MANAGEMENT. Akibatnya MANAGEMENT tidak melihat panel atau request history.

## Perubahan UI

- Tab history terpisah dihapus. Panel **Keputusan Terbaru** yang sama kini dipakai untuk kedua role.
- MANAGEMENT melihat panel sejak halaman dibuka, dengan loading, empty state, error/retry, filter tindakan/status, pencarian yang di-debounce, serta pagination.
- Fetch history berjalan pada mount dan hanya ketika role MANAGEMENT memiliki permission `workflow.history.read`. Perubahan filter/pencarian/halaman memicu fetch berikutnya; request tidak menunggu klik tab dan tidak mengikuti interval refresh Inbox.
- Endpoint daftar tetap `GET /approvals/management-history`; detail tindakan tetap memakai `GET /approvals/management-history/:actionLogId`.
- Hasil dikelompokkan per approval request dalam halaman aktif. Setiap tindakan berbeda ditampilkan sebagai entri timeline, termasuk tindakan MANAGEMENT oleh aktor lain. UI tidak meminta atau menampilkan identitas aktor/komentar.
- Kartu memakai judul dokumen, badge status, waktu, dan gaya timeline panel Keputusan Terbaru. Detail hanya ditampilkan dari respons endpoint detail.
- DOCUMENT_CONTROL tetap mengambil `recentDecisions` dari `GET /approvals/inbox`, dengan query dan cakupan backend yang tidak berubah.

## File yang diubah

- `apps/web/src/components/dashboard/approvals/ApprovalInbox.tsx` — fetch saat mount dan integrasi ke panel Keputusan Terbaru; tab history khusus dihapus.
- `apps/api/test/frontend-navigation-policy.spec.ts` — cek render panel per role dan sumber UI untuk fetch, filter, retry, pagination, timeline, serta detail.
- `docs/architecture/EDW_MANAGEMENT_RECENT_DECISIONS_UI_FIX.md` — laporan ini.

Tidak ada perubahan backend, authorization endpoint, permission baseline, database, migration, workflow, seed, atau data approval.

## Pengujian

- Vitest frontend render/policy dan test service history: **2 test files lulus, 26 tests lulus**. Karena web app belum memiliki DOM/browser test runner, pengujian UI memverifikasi render server-side dan kontrak source untuk fetch saat mount/fitur panel; interaksi browser end-to-end tidak dijalankan.
- Frontend TypeScript check: lulus.
- Frontend build: lulus. Vite menampilkan peringatan ukuran bundle di atas 500 kB, tetapi build berhasil.
- Prettier check untuk file terkait: lulus.
- `git diff --check`: lulus; output hanya berisi peringatan line ending dari file workspace lain yang sebelumnya berubah.
