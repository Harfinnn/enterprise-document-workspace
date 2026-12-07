# EDW — Root Cause Penolakan Approval Role MANAGEMENT

**Jenis pemeriksaan:** read-only; tidak ada source code atau database yang diubah.

## Kesimpulan

Defect pada validasi role revisi di `ApprovalsService.approveStep()` terbukti: untuk **setiap** tahap pada semua request revisi, service mensyaratkan role `DOCUMENT_CONTROL` selain role approver tahap aktif. Request yang diperiksa adalah revisi dengan tahap aktif `MANAGEMENT`, sehingga principal yang hanya memiliki role MANAGEMENT akan ditolak walaupun MANAGEMENT cocok dengan approver tahap aktif.

Ini bukan ketidakcocokan role ID dengan nama role, bukan pembacaan hanya terhadap primary role, dan bukan department scope atau assigned-user mismatch untuk request ini.

## Lokasi ForbiddenException dan kondisi

Literal `Role Anda tidak berwenang menyetujui tahapan ini.` hanya ditemukan di [approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L1989-L1992), pada `approveStep()`.

Sebelum pengecekan tersebut service memastikan pengguna ada dan aktif, request ada dan berstatus `IN_PROGRESS`, serta tahap `currentStepOrder` ada dan berstatus `PENDING` ([approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L1893-L1975)). Lalu:

- `isRevisionRequest` ditentukan dari `approvalRequest.revisionType !== null`.
- `hasDocumentControlRole` memeriksa seluruh `user.userRoles` untuk `role.code === 'DOCUMENT_CONTROL'`.
- `hasRequiredRole` juga memeriksa seluruh `user.userRoles`, dengan membandingkan `role.id` ke `currentStep.approverRoleId`.
- Forbidden dilempar bila `(isRevisionRequest && !hasDocumentControlRole) || !hasRequiredRole`.

Jadi approval tidak memakai primary role saja, tidak membandingkan nama role untuk kecocokan approver, dan tidak memakai permission sebagai pengganti role tahap. Permission `approval.execute` adalah guard route tersendiri pada [approvals.controller.ts](../../apps/api/src/approvals/approvals.controller.ts#L218-L234); exception literal yang dilaporkan berasal dari validasi service setelah request masuk ke handler tersebut.

### Assigned approver dan department scope

Pada approval biasa, service memeriksa `assignedUserId` dan `departmentScope` setelah validasi role ([approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L2010-L2056)). Pemeriksaan tersebut dibatasi dengan `!isRevisionRequest`, sehingga tidak dijalankan untuk request revisi. Untuk request yang diperiksa, snapshot juga menunjukkan `ANY_DEPARTMENT` dan tidak ada assigned user. Keduanya bukan penyebab Forbidden dengan pesan role tersebut.

## Konfigurasi workflow dan penyimpanan approver

Master Workflow menampilkan opsi approver sebagai `{id, code, name}` dan mengirim `approverRoleId` pada payload tiap tahap: [WorkflowFormModal.tsx](../../apps/web/src/components/dashboard/approvals/components/WorkflowFormModal.tsx#L108-L125). Endpoint opsi role menyaring role yang memiliki `approval.execute` di [access-control.service.ts](../../apps/api/src/access-control/access-control.service.ts#L64-L77).

Saat workflow dibuat, backend memvalidasi bahwa setiap `approverRoleId` ada, lalu menyimpan ID tersebut ke `ApprovalStep.approverRoleId` ([approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L151-L169), [approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L202-L225)). Pembaruan workflow melakukan validasi dan penyimpanan ID dengan cara yang sama ([approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L631-L647), [approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L702-L717)).

Saat approval request dibuat, workflow step disalin menjadi snapshot `ApprovalStepInstance`, termasuk `approverRoleId`, department scope, dan specific department ([approvals.service.ts](../../apps/api/src/approvals/approvals.service.ts#L1817-L1834)). Approval kemudian membaca snapshot ini untuk menentukan tahap aktif. Karena itu, perubahan template setelah submission tidak mengganti approver pada request yang sudah berjalan.

## Pemeriksaan request yang dilaporkan

Dilakukan query Prisma **SELECT-only** pada ID `54db6a95-9d79-4ae1-97ac-68920406d03b`; hasilnya dibatasi pada status, urutan tahap, kode role, scope, serta ada/tidaknya assigned user. Tidak ada nama, email, atau identitas pengguna yang dibaca atau dimasukkan ke laporan.

Hasil database:

- Request berstatus `IN_PROGRESS`, tahap aktif nomor 2, dan merupakan request revisi (`revisionType` terisi).
- Workflow terkait berstatus aktif saat ini dan berlaku untuk semua document type.
- Tahap 1 pada template dan snapshot memakai role `DOCUMENT_CONTROL`; snapshot tahap 1 sudah `APPROVED`.
- Tahap 2 pada template dan snapshot memakai role `MANAGEMENT`; snapshot tahap 2 berstatus `PENDING` dan merupakan tahap aktif.
- Snapshot tahap aktif menggunakan `ANY_DEPARTMENT`, tanpa specific department dan tanpa assigned user.

Dengan demikian, role MANAGEMENT **terdaftar dan benar-benar tersimpan sebagai approver tahap aktif** pada workflow maupun snapshot request. Tidak ditemukan mismatch antara role ID yang disimpan dan role code terkait.

Konteks token yang diberikan menyatakan principal memiliki role MANAGEMENT. Namun, `approveStep()` memuat ulang `userRoles` dari database pada awal method dan mengevaluasi membership tersebut, bukan daftar role JWT secara langsung. Identitas pengguna/request actor tidak tersedia, sehingga membership role database milik principal pada saat gagal tidak dapat diperiksa. Jika role database sesuai konteks token dan principal tidak memiliki DOCUMENT_CONTROL, kondisi revisi membuat `hasDocumentControlRole` bernilai false dan itulah jalur 403 meskipun `hasRequiredRole` cocok. Jika role database berbeda dari token, `hasRequiredRole` juga dapat menjadi false. Karena itu, defect kode dan konfigurasi request terbukti; cabang boolean spesifik yang menyebabkan percobaan aktual tidak dapat dibedakan tanpa identitas actor atau trace request.

## Root cause kode yang terbukti

Validasi lama membatasi semua approval revisi kepada pengguna yang memiliki `DOCUMENT_CONTROL`, meskipun workflow revisi memiliki beberapa tahap dengan approver role berbeda. Request ini sudah melewati tahap Document Control dan snapshot tahap aktifnya adalah MANAGEMENT. Aturan tambahan itu bertentangan dengan approver tahap yang dikonfigurasi dan akan menolak principal MANAGEMENT-only. Ini merupakan penyebab kode yang terbukti dan sesuai dengan gejala; konfirmasi final terhadap membership actor pada saat percobaan memerlukan trace/request actor ID yang tidak tersedia dalam audit ini.

## Rekomendasi perbaikan minimal

Jadikan `currentStep.approverRoleId` sebagai sumber otorisasi role pada **setiap** tahap, termasuk request revisi, dengan mencocokkan ID terhadap salah satu role pengguna. Hapus atau persempit syarat `isRevisionRequest && !hasDocumentControlRole` agar hanya diterapkan pada tahap yang memang dikonfigurasi untuk Document Control, bukan semua tahap revisi.

Pertahankan validasi assigned approver dan department scope pada alur yang menerapkannya, serta pertahankan pemeriksaan khusus integritas Working Copy/publikasi revisi yang terpisah setelah validasi role. Laporan ini hanya mengidentifikasi perbaikan yang disarankan; tidak ada perubahan implementasi dilakukan.
