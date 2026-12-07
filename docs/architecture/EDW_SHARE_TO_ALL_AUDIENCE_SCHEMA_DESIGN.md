# EDW — Share to All Audience Schema Design

Tanggal audit: 5 Desember 2026
Mode: read-only; rancangan, bukan perubahan schema atau implementasi.

## Ringkasan rekomendasi

Gunakan model grant audience tersendiri per `DocumentVersion` dengan `createdAt`/`revokedAt`, pemberi grant, snapshot jenis scope, relasi role penerima, dan snapshot `departmentId` untuk scope Department Head. Tetap pisahkan grant ini dari direct share per user dan dari `Document.sharedToAllAt` yang merupakan publikasi global tingkat dokumen.

Kebijakan pemberi menentukan scope yang disimpan saat grant dibuat:

- IT_SUPERADMIN atau DOCUMENT_CONTROL → `ALL_USERS`.
- MANAGEMENT → role DEPARTMENT_HEAD dan USER lintas department.
- DEPARTMENT_HEAD → role USER dan department actor dari database pada saat grant.
- USER → ditolak.

Rekomendasi penerima bersifat dinamis berdasarkan role dan department saat dibaca, sedangkan jenis scope dan department grant bersifat snapshot. Konsekuensi perpindahan role/department dijelaskan pada §5 dan memerlukan keputusan bisnis sebelum implementasi.

## 1. Kondisi schema existing

### Struktur saat ini

- `Document.sharedToAllAt/sharedToAllById` menyimpan publikasi global di tingkat dokumen. `Document` memiliki relasi `sharedToAllBy` ke `User`.
- `DocumentVersion.sharedToAllAt/sharedToAllById` menyimpan satu flag publikasi global dan satu actor per versi. Relasinya `sharedToAllBy` ke `User`.
- `DocumentShare` menyimpan direct share: `documentId`, nullable `documentVersionId`, `sharedWithUserId`, `sharedByUserId`, `createdAt`, dan nullable `revokedAt`. Relasi penerima/pemberi mengarah ke `User`; versi dan dokumen menjadi resource grant.
- `User.departmentId` dan relasi `UserRole → Role` menyediakan data department dan role aktual. `Role.code` adalah identitas policy yang saat ini dibaca service.
- Tidak ada model audience role/department untuk publikasi versi dan tidak ada riwayat revoke Share to All. `sharedToAllAt = null` menghapus keadaan aktif sebelumnya.

Bukti: `apps/api/prisma/schema.prisma` model `Document` sekitar baris 242-290, `DocumentShare` 293-312, `DocumentVersion` 314-365, `User` 121-175, `Role`/`UserRole` 178-213.

### Service dan controller saat ini

- Enam route sharing tetap meminta `document.share`: POST direct share, GET recipient lookup, GET share list, DELETE revoke direct share, POST Share All, DELETE unshare-all. Semuanya berada di `DocumentsController` dengan `JwtAuthGuard` dan `PermissionsGuard` pada controller.
- `shareAll()` hanya menerima IT_SUPERADMIN/DOCUMENT_CONTROL, menolak versi obsolete, lalu menulis `DocumentVersion.sharedToAllAt/sharedToAllById`. `unshareAll()` membersihkan dua kolom tersebut. Rujukan: `apps/api/src/documents/documents.service.ts:4148-4320`.
- `assertCanAccessDocumentVersion()` menerima setiap versi dengan `sharedToAllAt != null` tanpa audience filter. Rujukan: `documents.service.ts:4116-4144`.
- `getVersionManagement()`, `getComparisonVersions()`, `compareDocumentVersions()` dan pembacaan shell dokumen juga memasukkan `sharedToAllAt` dalam filter. Pengecekan itu perlu diganti/dilengkapi agar role dan department grant baru tidak menjadi grant global. Rujukan: `documents.service.ts:4035-4110, 4350-4395, 4543-4660`.
- Direct Sharing sudah memakai `DocumentShare.documentVersionId`; validasi policy role/recipient berada pada `assertCanManageDocumentShares()`, `isAllowedShareRecipient()`, `shareWithUsers()` dan `searchShareRecipients()` (`documents.service.ts:3492-3878`). USER tetap dibatasi dokumen personal miliknya dan USER satu department; MANAGEMENT/DEPARTMENT_HEAD punya filter role/departement sesuai policy yang disetujui sebelumnya.
- UI sekarang perlu membedakan satu atau lebih audience grants aktif; satu boolean `sharedToAllAt` yang dikirim ke row versi tidak cukup untuk menampilkan scope, pemilik grant, atau pilihan revoke yang tepat.

### Audit log

`shareWithUsers()`, `revokeUserShare()`, `shareAll()`, dan `unshareAll()` tidak memanggil `AuditLogService` pada jalur saat ini. `AuditLogService` sudah menyediakan `logInTransaction(tx, input)` yang gagal secara eksplisit di transaksi, serta `logOrThrow()`; metode `log()` menangkap kegagalan. Rujukan: `apps/api/src/audit/audit-log.service.ts:19-55` dan service sharing di atas.

Karena grant/revoke adalah perubahan authorization, implementasi audience sebaiknya membuat/mencabut record dan menulis audit menggunakan `logInTransaction` dalam transaksi yang sama. Jangan memakai `log()` yang swallow failure untuk event yang kebijakan auditnya wajib atomik.

## 2. Masalah teknis

1. Flag `sharedToAllAt` menganggap semua user sebagai audience. Tidak ada cara membedakan ALL_USERS dari role audience atau role-plus-department audience.
2. Hanya ada satu pemberi dan satu waktu aktif per versi; tidak mendukung grant bersamaan dari MANAGEMENT dan DEPARTMENT_HEAD, atau revoke salah satu tanpa mematikan grant lainnya.
3. Revoke menghapus timestamp/actor, sehingga riwayat publikasi/revoke tidak dapat ditelusuri dari tabel resource.
4. F-02 melakukan pemeriksaan audience versi di beberapa query dan helper. Menambahkan cek hanya pada download/preview tidak cukup: history, detail, compare, shell document, dan semua file retrieval harus memakai keputusan audience yang sama.
5. `unshareAll()` menolak versi obsolete, sementara grant lama tetap aktif pada schema dan pemeriksaan akses versi tidak menolak `isObsolete`. `getVersionFile()` saat ini memeriksa status dokumen, bukan status obsolete versi. Ini membuat kebijakan akses lama setelah versi obsolete tidak konsisten. Keputusan bisnis diperlukan (§5).
6. Direct shares dan Share to All tidak menghasilkan event audit sharing di source saat ini.

## 3. Alternatif desain

### Alternatif A — Tambah scope fields pada `DocumentVersion`

Tambahkan `shareAudienceScope`, `shareAudienceDepartmentId`, dan role audience (array kode atau relasi) pada `DocumentVersion`, lalu pertahankan `sharedToAllAt/sharedToAllById`.

**Kelebihan:** migration dan query lebih kecil; scope versi tersimpan eksplisit; cukup untuk satu publikasi aktif per versi.

**Kekurangan:** tetap hanya satu audience aktif; share dari actor/role kedua harus menimpa atau ditolak; tidak ada riwayat grant/revoke; unshare tidak bisa menarget satu pemberi; role audience dalam scalar array tidak memiliki FK dan rawan code drift. Menambah tabel role link membantu integritas tetapi tidak menyelesaikan satu-grant-per-versi dan history.

### Alternatif B — Grant audience terpisah per versi (direkomendasikan)

Setiap operasi Share to All membuat satu record audience grant dengan scope dan actor snapshot. Grant tetap tercatat setelah dicabut (`revokedAt`), mendukung beberapa sumber akses yang berdiri sendiri, dan tidak bercampur dengan direct share per User.

**Kelebihan:** revoke satu grant tidak mematikan grant lain; histori actor/scope dapat diaudit; grant global dan role-scoped memiliki model akses yang berbeda; versi yang sama dapat menerima policy audience independen.

**Kekurangan:** model dan query lebih luas; semua titik F-02 perlu konsisten; UI/API perlu mengelola ID grant; perlu indeks dan test kombinasi grant; kebijakan recipient role dinamis perlu diputuskan.

### Alternatif C — Snapshot setiap penerima sebagai baris direct share

Saat Share to All, materialisasikan semua user yang lolos ke `DocumentShare` per versi.

**Kelebihan:** pembacaan akses sederhana karena setiap penerima menjadi row version share; department/role diperiksa pada saat pembuatan.

**Kekurangan:** pengguna baru tidak otomatis mendapat akses; perpindahan department/role tidak mengubah snapshot; row count dapat sangat besar; schema existing tidak menandai baris mana yang berasal dari direct share versus Share to All; revoke massal berisiko mencabut direct share dari pemberi yang sama. Tambahkan batch/grant ID pun pada praktiknya menciptakan model grant tambahan seperti Alternatif B.

## 4. Contoh rancangan Prisma — Alternatif B

Proposal berikut adalah gambaran struktur, **tidak diterapkan**. Enum nama harus disesuaikan dengan konvensi schema EDW sebelum migration.

```prisma
enum DocumentVersionAudienceScope {
  ALL_USERS
  ROLE_SET
  DEPARTMENT_ROLE_SET
}

model DocumentVersion {
  // field dan relasi versi yang sudah ada tetap dipertahankan
  audienceGrants DocumentVersionAudienceGrant[]
}

model User {
  // relasi User lain tetap ada
  versionAudienceGrantsCreated DocumentVersionAudienceGrant[]
    @relation("VersionAudienceGrantSender")
}

model Department {
  // relasi Department lain tetap ada
  versionAudienceGrants DocumentVersionAudienceGrant[]
}

model Role {
  // relasi Role lain tetap ada
  versionAudienceGrants DocumentVersionAudienceRole[]
}

model DocumentVersionAudienceGrant {
  id                String   @id @default(uuid()) @db.Uuid
  documentVersionId String   @db.Uuid
  sharedByUserId    String   @db.Uuid
  scope             DocumentVersionAudienceScope
  departmentId      String?  @db.Uuid
  createdAt         DateTime @default(now())
  revokedAt         DateTime?

  version DocumentVersion @relation(fields: [documentVersionId], references: [id], onDelete: Restrict)
  sharedBy User @relation("VersionAudienceGrantSender", fields: [sharedByUserId], references: [id], onDelete: Restrict)
  department Department? @relation(fields: [departmentId], references: [id], onDelete: Restrict)
  roles DocumentVersionAudienceRole[]

  @@index([documentVersionId, revokedAt])
  @@index([sharedByUserId, revokedAt])
  @@index([departmentId, revokedAt])
}

model DocumentVersionAudienceRole {
  audienceGrantId String @db.Uuid
  roleId          String @db.Uuid

  audienceGrant DocumentVersionAudienceGrant @relation(fields: [audienceGrantId], references: [id], onDelete: Cascade)
  role Role @relation(fields: [roleId], references: [id], onDelete: Restrict)

  @@id([audienceGrantId, roleId])
  @@index([roleId, audienceGrantId])
}
```

### Invariant yang perlu divalidasi di service dan database

- `ALL_USERS`: `departmentId` null dan tanpa role links.
- `ROLE_SET`: `departmentId` null dan minimal satu role link; scope MANAGEMENT berisi role DEPARTMENT_HEAD dan USER.
- `DEPARTMENT_ROLE_SET`: `departmentId` wajib dan role set hanya USER.
- Actor role/permission, active state, resource access, department dan versi target divalidasi dari database ketika grant dibuat. DTO tidak boleh menerima arbitrary role IDs, scope, atau department ID sebagai otoritas.
- Simpan audience role IDs berdasarkan role system yang dicari lewat code di server. Jangan percaya role IDs yang dikirim client.
- Gunakan soft-revoke `revokedAt`, bukan delete. Grant record aktif dihitung dengan `revokedAt IS NULL`.
- Cegah race kondisi duplicate hanya bila kebijakan mengharuskan satu grant per creator/scope/resource; aturan unik harus mempertahankan histori record revoked. Jika beberapa grant aktif diperbolehkan, ID grant menjadi target revoke.
- Hindari cascade delete pada actor, department, role, dan versi bila kebijakan audit mewajibkan histori tetap utuh; gunakan soft delete/Restrict sesuai aturan retensi EDW.

## 5. Perilaku audience dan keputusan bisnis

Rekomendasi di kolom terakhir adalah usulan, bukan asumsi kebijakan final.

| Peristiwa | Audience dinamis (relasi role + department snapshot) | Snapshot penerima | Rekomendasi |
| --- | --- | --- | --- |
| Pengguna baru mendapat role DEPARTMENT_HEAD/USER | Mulai mendapat akses jika role memenuhi grant aktif. | Tidak mendapat akses sampai grant diperbarui. | Dinamis sesuai semantik “Share to All”; perlu menyetujui auto-grant bagi pengguna baru. |
| Pengguna berpindah department | Untuk grant DEPARTMENT_ROLE_SET, akses ke grant lama hilang saat keluar dari department snapshot; pengguna yang masuk department snapshot dapat memperoleh akses selama role USER. | Akses lama mengikuti keputusan waktu share; biasanya tetap pada user snapshot walau department berubah. | Snapshot department pemberi saat create, membership penerima dinamis. Putuskan apakah user yang pindah keluar harus tetap bisa baca. |
| Pengguna berganti role | Akses mengikuti role saat ini; ditambahkan/diambil ketika keanggotaan role berubah. | Akses tetap mengikuti user ID snapshot, sampai revoke. | Dinamis; segera batasi setelah role yang memenuhi scope dilepas. |
| Pemberi kehilangan role | Grant yang tersimpan tetap berlaku karena scope dipilih saat pembuatan; hak revoke dapat dibatasi terpisah. | Grant tetap berlaku ke user snapshot. | Jangan menghitung audience dari role pemberi saat ini; itu bisa memperluas grant lama bila pemberi dipromosikan. Simpan scope snapshot. |
| Grant dicabut | Hanya record grant tersebut tidak lagi berkontribusi ke akses; grant lain tetap hidup. | Cabut batch/grant yang memuat penerima. | `revokedAt` pada satu grant; Direct Share tidak terpengaruh. |
| Versi menjadi obsolete | Belum ditentukan: grant bisa tetap mengizinkan akses historis, atau versi obsolete dapat ditolak baca. | Sama; snapshot tidak menetapkan status versi. | Tolak grant baru. Tentukan apakah grant aktif tetap memberi read; revoke harus tetap bisa dilakukan untuk versi obsolete. Saat ini `unshareAll()` justru menolak obsolete dan pemeriksaan versi tidak mengecek `isObsolete`. |
| Pengguna multi-role | Management hanya lolos jika semua role penerima berada dalam `{DEPARTMENT_HEAD, USER}`; department-head scope hanya role USER di department snapshot. Role tambahan di luar allowlist membuat penerima tidak lolos. | User dipilih sesuai policy di saat snapshot dibuat. | Ikuti kebijakan Direct Sharing saat ini yang memeriksa seluruh role recipient, bukan sekadar satu role cocok. IT/DC `ALL_USERS` tidak membatasi role. |

### Model effective access

Sumber akses efektif harus tetap merupakan union yang eksplisit:

1. Akses penuh existing (owner, department policy, document-wide global/direct grant, atau pengecualian enterprise yang berlaku).
2. Direct `DocumentShare` aktif untuk user dan versi tersebut.
3. Satu atau lebih audience grant aktif yang scope-nya mencakup role/department user saat ini.

Revoke satu sumber tidak boleh menghilangkan sumber lain. F-02 harus tetap membatasi versi satu per satu jika caller tidak memiliki full document access. Role/permission endpoint (`document.read`, `document.version.read`, `document.download`, `document.share`) tetap merupakan gate terpisah dari resource grant; audience tidak memberi hak edit atau upload.

## 6. Analisis keamanan dan kompatibilitas

### Pertahankan F-02 dan F-04

- Buat satu helper terpusat untuk evaluasi audience grant user terhadap version ID; semua jalur versi memanggil helper/where builder yang sama.
- Perbarui minimal `assertCanAccessDocumentVersion()`, filter `getVersionManagement()`, `getComparisonVersions()`, `compareDocumentVersions()`, preview/download, dan Working Copy source. Pastikan history/detail tidak memunculkan versi tanpa grant.
- Scope Management memakai hanya role DEPARTMENT_HEAD/USER dari semua department. Department Head memakai role USER dan department snapshot; `departmentId` dari payload tidak pernah digunakan sebagai sumber scope.
- `ALL_USERS` IT/DC mengikuti perilaku global existing; MANAGEMENT/DEPARTMENT_HEAD tidak pernah menulis scope tersebut.
- Revoke menarget `audienceGrantId`; jangan mengubah `DocumentShare.revokedAt` untuk revoke Share to All. Jangan revoke grant orang lain kecuali policy administrator memutuskan override.
- Direct Sharing yang sudah ada tetap jadi sumber sendiri, tidak otomatis digabung/dihapus saat Share to All dibuat atau dicabut.

### Share to All versus publikasi global yang sudah ada

`Document.sharedToAllAt` adalah publikasi di level document; `DocumentVersion.sharedToAllAt` adalah publikasi global versi saat ini. Model audience baru sebaiknya mengganti fungsi flag versi setelah data kompatibel, bukan menggunakan satu flag untuk dua arti. Pertahankan `Document.sharedToAllAt` sebagai sumber dokumen-level yang existing sampai policy document-level diubah terpisah.

### Perubahan role sumber

Scope menyimpan snapshot kewenangan penerbit (`ALL_USERS`, role set, atau department-role set) saat grant dibuat. Dengan demikian role pemberi yang berubah tidak mengubah audience lama dan tidak dapat memperluasnya secara retroaktif. Satu kebijakan terpisah perlu menentukan siapa dapat mencabut grant setelah pemberi tidak lagi memiliki role: rekomendasi adalah pemilik grant selama masih `document.share` dan administrator IT/DC dengan permission tersebut dapat mencabut; gunakan service check yang eksplisit.

### Audit

Catat grant dan revoke sebagai audit event dalam transaksi yang sama dengan perubahan `DocumentVersionAudienceGrant` menggunakan `AuditLogService.logInTransaction`. Isi metadata minimal: version/document ID, audience grant ID, scope, role codes yang disimpan, department snapshot jika ada, actor, dan waktu. Hindari metadata PII penerima karena scope bersifat role-based. Keberhasilan mutasi tanpa event audit tidak boleh dianggap berhasil jika audit diwajibkan.

### Versi obsolete

Saat ini direct/Share All creation menolak versi obsolete; `unshareAll()` juga menolaknya. Pemeriksaan `assertCanAccessDocumentVersion()` tidak memfilter `isObsolete`; pembacaan file menolak document status OBSOLETE tetapi tidak memeriksa status obsolete versi. Rekomendasi minimum: izinkan revoke selalu, termasuk saat versi obsolete. Minta keputusan apakah versi obsolete tetap dapat dibaca oleh grant lama atau semua audience access ditolak otomatis; jangan mengubah semantik historis tanpa keputusan.

## 7. Dampak implementasi

| Area | Dampak yang diharapkan |
| --- | --- |
| Prisma | Tambah enum dan 2 model grant/role-link; relasi ke DocumentVersion, User (pemberi), Role, Department. Tidak mengubah `DocumentShare` langsung. |
| Controller | POST Share to All membuat audience grant sesuai role; revoke harus dapat menarget grant ID, kemungkinan path DELETE baru/diubah. Semua route tetap `document.share`. |
| Service | Role issuer → scope mapping; audience create/revoke, target active grant untuk UI, resource/department check, validasi obsolete; transactional audit. |
| DTO | Jangan terima audience role/department IDs dari client. Jika API membutuhkan pilihan grant saat revoke, hanya audience grant ID; service pastikan grant milik version path dan actor berwenang. |
| F-02 query | Akses role audience harus masuk ke helper/query predicate yang sama untuk history, compare, detail, preview, download dan Working Copy. Shell dokumen tidak boleh menjadi full document access hanya karena ada audience grant versi. |
| Frontend | Dialog perlu menampilkan label scope yang benar dan daftar beberapa audience grant aktif; Share All tampil hanya sesuai role+permission; revoke per grant; update status setelah success. Direct Share User list tetap terpisah. |
| Audit | Tambah peristiwa GRANTED/REVOKED untuk audience; direct-share events juga belum dicatat source dan dapat direncanakan terpisah tanpa mengubah policy. |
| Test | Role/permission endpoint, scope mapping, multi-role recipient, new user/role assignment, department transfer, pemberi kehilangan role, overlap sources, revoke per grant, obsolete, F-02 setiap endpoint, audit rollback. |

### Dampak pada data existing dan strategi migration

1. **Expand schema:** buat enum/tabel/relasi/index terlebih dahulu. Jangan mengubah data role/permission.
2. **Backfill flag versi aktif:** setiap `DocumentVersion` dengan `sharedToAllAt != null` menjadi audience grant `ALL_USERS`, `sharedByUserId` dari `sharedToAllById`, `createdAt` disalin dari timestamp. Flag versi lama belum menyimpan event revoke terdahulu, sehingga histori sebelum backfill tidak dapat direkonstruksi.
3. **Jangan backfill ke audience versi** dari `Document.sharedToAllAt`; itu sumber document-level berbeda dan tetap dipertahankan.
4. Pertahankan seluruh `DocumentShare` rows, termasuk `documentVersionId = null` legacy, tanpa konversi. Direct share adalah grant user-specific terpisah.
5. Deploy audience-aware API terkoordinasi; query harus sementara membaca grant baru dan flag legacy sampai seluruh instance lama berhenti menulis. Jangan biarkan legacy flag global dan grant scoped aktif tanpa aturan prioritas yang jelas. Untuk menghindari rollout campuran yang membuat akses role baru terabaikan oleh instance lama, aktifkan fitur baru setelah seluruh API menjalankan evaluator audience baru.
6. Verifikasi jumlah flag lama, actor/timestamp nullability, backfill count, hasil akses per versi dan audit. Setelah cutover berhasil, null-kan/deprecate flag version-level lewat migration lanjutan; kolom document-level tetap.
7. Tidak ada migration atau operasi data yang dijalankan dalam audit ini.

## 8. Rencana test sebelum implementasi

- IT_SUPERADMIN/DOCUMENT_CONTROL membuat `ALL_USERS`; user lintas role menerima akses ke versi target; versi lain tetap tertutup.
- MANAGEMENT grant berisi hanya Role DEPARTMENT_HEAD dan USER; penerima di semua department dapat membaca versi target; role lain dan mixed-role dengan role tidak diizinkan ditolak.
- DEPARTMENT_HEAD grant menyimpan department actor dari database; hanya USER satu department mendapat akses. Manipulasi department request tidak mengubah scope.
- USER ditolak Share to All walaupun punya `document.share`; Direct Sharing F-04 tetap personal-owner/same-department.
- Simultaneous grants dari role berbeda menghasilkan beberapa grant independen; revoke satu tidak menghilangkan akses dari grant lain/direct share/document access.
- User baru memperoleh/tidak memperoleh akses sesuai keputusan audience dinamis vs snapshot; tes role assignment, role removal, department transfer, multi-role.
- Promotion/demotion pemberi tidak memperluas scope grant yang sudah aktif.
- Revoke memeriksa grant ID sesuai version path dan otorisasi actor; non-owner non-admin tak dapat revoke grant lain.
- Versi obsolete: test create denied, revoke allowed, dan read mengikuti keputusan bisnis yang ditetapkan.
- F-02 regression: Version Management list, compare list/operation, detail, preview, download, Working Copy source memeriksa grant versi target.
- Audit event tercatat bersama mutasi; kegagalan audit rollback grant/revoke; audit metadata tidak memuat PII berlebih.
- Backfill fixture flag `DocumentVersion.sharedToAllAt` menghasilkan `ALL_USERS`, sedangkan `Document.sharedToAllAt` tidak berubah.

## 9. Keputusan bisnis yang diperlukan sebelum coding

1. **Membership audience dinamis atau snapshot user?** Rekomendasi: role membership dinamis; department scope disimpan snapshot dari actor saat publish.
2. **Department transfer:** user yang pindah keluar department harus langsung kehilangan grant department lama? Rekomendasi: ya. User baru/pindahan yang masuk department tersebut lalu ber-role USER mendapat akses dari grant aktif?
3. **Multi-role:** apakah penerima dengan role tambahan di luar allowlist dikeluarkan seluruhnya? Rekomendasi: ya, konsisten dengan Direct Sharing; atau business owner bisa memilih “any allowed role” yang berpotensi mengizinkan MANAGEMENT/IT/DC melalui role USER tambahan.
4. **Pemberi kehilangan role:** apakah grant tetap berlaku? Rekomendasi: ya berdasarkan scope snapshot; revoke dapat dilakukan grant owner yang masih punya `document.share` atau IT/DC administrator yang memiliki permission.
5. **Obsolete:** apakah grant lama tetap memungkinkan baca historical version? Rekomendasi: tolak grant baru, izinkan revoke, dan putuskan apakah akses baca lama tetap ada. Source kini masih mengizinkan version access meski `isObsolete`; perlu keputusan sebelum mengubah.
6. **Konkurensi:** apakah boleh ada beberapa Share to All scopes aktif per versi sekaligus? Rekomendasi: ya, agar grant Management, Department Head, dan enterprise tidak saling menimpa; revoke per audience grant.
7. **Data migration/deployment:** setujui rollout terkoordinasi dan backfill versi lama sebagai `ALL_USERS` karena service lama hanya mengizinkan IT/DC.
8. **Audit retention:** berapa lama grant/revoke history perlu dipertahankan setelah versi/dokumen dihapus? Rekomendasi soft delete/retention dengan FK Restrict, bukan cascade menghapus jejak.

## 10. Batas cakupan

Audit dilakukan terhadap schema, service/controller, akses versi F-02, direct-sharing F-04, route dan `AuditLogService`. Tidak ada perubahan source/schema, migration, database, seed, RBAC reconcile, atau permission baseline. File ini merupakan proposal desain read-only; implementasi menunggu persetujuan atas keputusan pada §9.
