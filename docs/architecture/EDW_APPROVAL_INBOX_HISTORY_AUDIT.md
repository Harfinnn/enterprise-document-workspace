# Audit Approval Inbox History untuk MANAGEMENT

## Kesimpulan

Approval History sudah dicatat di backend, tetapi halaman **Approval Inbox** bukan daftar riwayat. Halaman ini mengambil request yang masih `IN_PROGRESS` dan hanya menampilkan panel “Keputusan Terbaru” untuk role `DOCUMENT_CONTROL`. Setelah MANAGEMENT menyetujui tahap terakhir, request keluar dari Inbox; MANAGEMENT tidak dapat memakai endpoint detail Inbox untuk membukanya kembali. Ada halaman dan endpoint **Review Requests** terpisah untuk riwayat revisi, tetapi service secara eksplisit hanya mengizinkan `DOCUMENT_CONTROL` dan `DEPARTMENT_HEAD`. Karena itu MANAGEMENT tidak dapat melihat riwayat request revisi melalui jalur yang tersedia, meskipun permission `workflow.history.read` terpasang.

Untuk request contoh `54db6a95-9d79-4ae1-97ac-68920406d03b`, data read-only membuktikan request berstatus `APPROVED`; tahap 2 dengan approver role `MANAGEMENT` berstatus `APPROVED`; terdapat `ApprovalActionLog` `APPROVE` untuk tahap 2; dan terdapat `AuditLog` `APPROVAL_STEP_APPROVED`. Tidak ada identitas pengguna yang disertakan dalam hasil verifikasi ini.

## 1. Struktur halaman Approval Inbox

`ApprovalInbox.tsx` hanya menyediakan pencarian dan filter tahap (`ALL` atau tahap tertentu), bukan tab Inbox/History/Completed. Ia mengambil `GET /approvals/inbox`, memperbaruinya berkala, dan menyimpan `data` serta `recentDecisions` (`apps/web/src/components/dashboard/approvals/ApprovalInbox.tsx`, baris 185–200, 227–250, 263–266, 324–365). Setelah tindakan berhasil, halaman memuat ulang Inbox. Approval History pada detail/kartu menggunakan `actionLogs` dari request tersebut, sehingga hanya bisa dilihat selama request masih dapat dibuka.

Bagian “Keputusan Terbaru” muncul hanya jika API mengembalikan `recentDecisions` (`ApprovalInbox.tsx`, baris 686–704). Komponen tidak menambahkan tab riwayat untuk MANAGEMENT. Navigasi memang menampilkan Approval Inbox bagi `DOCUMENT_CONTROL` dan `MANAGEMENT`, tetapi menu Review Requests hanya tersedia untuk `DOCUMENT_CONTROL` dan `DEPARTMENT_HEAD` (`dashboard.navigation.ts`, baris 110–120 dan 153–158). Jadi perbedaan akses bukan karena MANAGEMENT dikeluarkan dari Inbox; pembatasan terjadi pada data riwayat dan halaman riwayat terpisah.

## 2. Endpoint dan filter backend

| Endpoint | Permission | Perilaku dan filter utama |
|---|---|---|
| `GET /api/approvals/inbox` | `approval.read` | `getInbox()` hanya mencari request `IN_PROGRESS` dengan dokumen belum dihapus, lalu menyaring tahap aktif yang `PENDING` dan `approverRoleId` cocok dengan salah satu role pengguna. Assigned user dan department scope diterapkan sesuai jenis request/tahap. (`approvals.controller.ts`, baris 140–151; `approvals.service.ts`, baris 939–983 dan 1078–1128.) |
| `GET /api/approvals/requests/:approvalRequestId/detail` | `approval.read` | Membaca tahap dan `actionLogs`, tetapi untuk pengguna selain Document Control request harus tetap muncul di Inbox pengguna. Request yang sudah selesai karenanya tidak lagi dapat dibuka MANAGEMENT lewat endpoint detail ini. (`approvals.controller.ts`, baris 153–163; `approvals.service.ts`, baris 1512–1601.) |
| `GET /api/approvals/review-requests` | `workflow.history.read` | Daftar request revisi saja (`revisionType != null`), dengan filter status opsional, pencarian judul/nomor dokumen, paginasi, urutan `submittedAt` terbaru. Respons memuat `completedAt`, tahap `actedAt`, dan `actionLogs.createdAt`. (`approvals.controller.ts`, baris 165–172; `approvals.service.ts`, baris 1244–1379.) |
| `GET /api/approvals/review-requests/:approvalRequestId` | `workflow.history.read` | Detail revisi dengan tahap dan action logs. Tetap tunduk pada pemeriksaan role/scope Review Requests. (`approvals.controller.ts`, baris 174–184; `approvals.service.ts`, baris 1382–1509.) |

Tidak ditemukan endpoint riwayat approval umum berdasarkan aktor atau endpoint yang mengembalikan semua request selesai kepada approver. Status `APPROVED`, `REJECTED`, atau `RETURNED` memang dapat difilter di Review Requests, tetapi endpoint tersebut khusus request revisi dan scope-nya tetap berlaku.

## 3. Sumber data history dan pencatatan tindakan

Approval History di Inbox dan Review Requests dibentuk dari relasi tabel `ApprovalActionLog`, bukan dari tabel `AuditLog`. Model `ApprovalActionLog` menyimpan `approvalRequestId`, `actorUserId`, enum tindakan, komentar, transisi tahap, dan `createdAt` (`apps/api/prisma/schema.prisma`, baris 621–640). API memilih action logs beserta aktor dan timestamp untuk kedua tampilan (`approvals.service.ts`, baris 1054–1071, 1336–1355, 1474–1500). Frontend merender daftar itu sebagai Approval History (`ApprovalInbox.tsx`, baris 155–176; `ReviewRequests.tsx`, baris 357–375).

Alur service menyimpan `APPROVE` lalu menulis event generik `APPROVAL_STEP_APPROVED` ke AuditLog (`approvals.service.ts`, baris 2160–2169 dan 2191–2197). Reject menyimpan `REJECT` dan mencatat event `APPROVAL_STEP_REJECTED` (`approvals.service.ts`, baris 2420–2429 dan 2446–2452). Return menyimpan `RETURN_TO_SUBMITTER` dan event audit terkait (`approvals.service.ts`, baris 2704–2713 dan 2735). Rollback menyimpan tindakan `ROLLBACK_TO_PREVIOUS` (`approvals.service.ts`, baris 2978). Kedua tabel memiliki tujuan berbeda; endpoint tampilan history yang diperiksa tidak mengambil AuditLog. Skema enum action logs tidak memiliki tindakan delegasi, dan tidak ditemukan handler delegasi di controller/service Approval; permission `approval.delegate` pada baseline sendiri bukan bukti bahwa delegasi approval sudah dicatat.

## 4. Permission dan pembatasan akses

Baseline role MANAGEMENT memuat `workflow.history.read`, `approval.read`, `approval.execute`, serta permission keputusan terkait (`apps/api/prisma/rbac-baseline.ts`, baris 581–607). Permission controller mengizinkan MANAGEMENT memanggil route Inbox/detail dan Review Requests jika permission efektifnya sesuai. Namun, `getReviewRequestScope()` memiliki pemeriksaan tambahan: hanya pengguna aktif dengan role `DOCUMENT_CONTROL` atau `DEPARTMENT_HEAD` yang lolos. Document Control mendapat seluruh departemen; Department Head dibatasi ke `departmentId` sendiri. Pengguna lain, termasuk MANAGEMENT, menerima `ForbiddenException('Akses Review Requests tidak tersedia.')` (`approvals.service.ts`, baris 1217–1241).

Scope daftar/detail Review Requests juga membatasi dokumen ke departemen sendiri untuk non-Document Control dan hanya mencakup dokumen belum dihapus serta request revisi (`approvals.service.ts`, baris 1264–1289, 1382–1395). Ini mencegah pembacaan lintas departemen bagi Department Head, tetapi tidak menyediakan jalur akses yang terotorisasi bagi Management.

Pada Inbox, `recentDecisions` hanya di-query apabila pengguna memiliki role `DOCUMENT_CONTROL`; hasilnya hanya request revisi selesai (`revisionType != null`, status final) dengan tindakan tertentu, 15 item terbaru berdasarkan `completedAt`. Query itu tidak difilter ke aksi pengguna sendiri. Pengguna lain menerima array kosong (`approvals.service.ts`, baris 1130–1175). Maka MANAGEMENT tidak akan melihat keputusan yang baru dilakukan di panel tersebut. Detail Inbox juga membatasi non-Document Control pada item yang masih ada di Inbox (`approvals.service.ts`, baris 1588–1599).

## 5. Verifikasi request contoh (SELECT-only)

Pembacaan database untuk request yang disebutkan menghasilkan:

- Request adalah revisi dan berstatus `APPROVED`.
- Tahap 1 `DOCUMENT_CONTROL`: `APPROVED`, memiliki `actedAt`.
- Tahap 2 `MANAGEMENT`: `APPROVED`, memiliki `actedAt`.
- `ApprovalActionLog`: dua baris `APPROVE`, masing-masing untuk tahap 1 dan tahap 2, dengan timestamp.
- `AuditLog`: satu event `APPROVAL_SUBMITTED` dan dua event `APPROVAL_STEP_APPROVED` dengan timestamp.

Query hanya memilih status, kode role, jenis tindakan, urutan tahap, dan timestamp; tidak mengambil atau menampilkan nama, email, ID aktor, komentar, atau data pribadi. Tidak ada data yang diubah.

## 6. Penyebab riwayat tidak terlihat oleh MANAGEMENT

Penyebab yang terbukti adalah ketidakcocokan antara harapan pengguna dan cakupan UI/API saat ini:

1. Daftar utama Approval Inbox hanya berisi pekerjaan aktif `IN_PROGRESS`/tahap `PENDING`. Request yang selesai setelah keputusan MANAGEMENT hilang dari daftar.
2. Panel keputusan terbaru hanya untuk Document Control dan hanya mencakup revisi selesai, bukan riwayat pribadi atau riwayat per role MANAGEMENT.
3. Detail Inbox bagi MANAGEMENT hanya bisa dibuka selama request masih terlihat di Inbox.
4. Satu-satunya halaman riwayat yang ditemukan, Review Requests, hanya mencakup revisi dan menolak role MANAGEMENT di pemeriksaan scope service. Baseline permission `workflow.history.read` tidak menghapus pembatasan tersebut.
5. Approval dan audit sudah tercatat. Jadi masalahnya bukan catatan approval tidak dibuat, melainkan tidak ada endpoint/tampilan yang menyajikan catatan itu kepada MANAGEMENT dalam scope yang sesuai.

## 7. Rekomendasi implementasi minimal

Tambahkan tampilan riwayat terpisah untuk Approval Inbox dan endpoint yang mengembalikan request selesai yang benar-benar berhak dilihat Management. Pilihan paling sempit adalah menyaring tindakan historis berdasarkan `ApprovalActionLog.actorUserId = userId` untuk riwayat pribadi; jika kebijakan meminta riwayat seluruh tahap role MANAGEMENT, batasi berdasarkan role ID pada tahap yang ditugaskan dan tetap terapkan visibilitas dokumen/departemen yang sudah berlaku. Lakukan pemeriksaan authorization server-side pada daftar dan detail, bukan hanya menyembunyikan menu. Pertahankan filter dokumen dan department scope yang ada, serta jangan memberikan akses lintas departemen/global berdasarkan `workflow.history.read` saja.

Gunakan `ApprovalActionLog` sebagai sumber daftar riwayat tindakan approval karena tabel tersebut mengikat aksi pada request/tahap/aktor. AuditLog dapat ditampilkan terpisah untuk kebutuhan audit umum, dengan permission `audit.read`; jangan mencampur kedua sumber tanpa definisi semantik yang jelas.

## File dan baris kode terkait

- [`ApprovalInbox.tsx`](../../apps/web/src/components/dashboard/approvals/ApprovalInbox.tsx#L185) — state, pengambilan Inbox, action logs, dan panel recent decisions.
- [`ReviewRequests.tsx`](../../apps/web/src/components/dashboard/approvals/ReviewRequests.tsx#L136) — daftar/detail revisi, filter status, dan tampilan Approval History.
- [`dashboard.navigation.ts`](../../apps/web/src/components/dashboard/dashboard.navigation.ts#L110) — role yang melihat menu Approval Inbox dan Review Requests.
- [`approvals.controller.ts`](../../apps/api/src/approvals/approvals.controller.ts#L140) — endpoint Inbox/detail/review requests dan permission.
- [`approvals.service.ts`](../../apps/api/src/approvals/approvals.service.ts#L939) — query/scope Inbox dan `recentDecisions`.
- [`approvals.service.ts`](../../apps/api/src/approvals/approvals.service.ts#L1217) — gate role dan department untuk Review Requests.
- [`approvals.service.ts`](../../apps/api/src/approvals/approvals.service.ts#L1512) — akses detail Inbox pasca aksi.
- [`approvals.service.ts`](../../apps/api/src/approvals/approvals.service.ts#L2160) — pencatatan action `APPROVE` dan event AuditLog.
- [`schema.prisma`](../../apps/api/prisma/schema.prisma#L621) — model `ApprovalActionLog` dan `AuditLog`.
- [`rbac-baseline.ts`](../../apps/api/prisma/rbac-baseline.ts#L581) — baseline permission MANAGEMENT.

**Batas audit:** source code workspace dan request contoh diverifikasi; tidak ada source code atau database yang diubah. Audit ini tidak memeriksa konfigurasi permission aktual untuk setiap akun individual.
