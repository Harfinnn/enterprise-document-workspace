# EDW Document Sharing — Existence Audit (Read-Only)

Tanggal pemeriksaan: 4 Desember 2026

## Kesimpulan

**FITUR ADA TETAPI TIDAK TERLIHAT.** Backend masih memiliki route direct/version sharing, daftar penerima, pencabutan, serta Share to All. `DocumentWorkspace.tsx` masih berisi modal dan logika UI lengkap, tetapi pada source yang diperiksa tidak ada jalur yang pernah membuka modal atau memilih versi target: `setIsShareModalOpen(true)` tidak ditemukan di frontend dan `setSelectedShareVersionId(...)` hanya dipanggil untuk mengosongkan nilai saat modal ditutup. Karena itu modal, tombol pilihan Share to Users/Share to All, daftar penerima, dan tombol pencabutan tidak dapat dijangkau melalui UI saat ini. Tombol Share pada area workspace juga tidak dirender pada kode yang diperiksa.

Ini adalah temuan source code, bukan bukti kondisi browser runtime atau permission mapping database aktif. Tidak ada database yang diakses.

## 1. Keberadaan fitur

| Kemampuan | Status berdasarkan source |
| --- | --- |
| Direct Sharing ke pengguna tertentu | **Backend tersedia**, pada tingkat versi (`documentVersionId`). Frontend modal dan handler ada, namun tak ada pemicu pembuka modal sehingga alur UI tidak terjangkau. |
| Share to All | **Backend tersedia**, pada tingkat versi melalui `DocumentVersion.sharedToAllAt`. UI modal menyediakan alurnya untuk IT_SUPERADMIN/DOCUMENT_CONTROL, tetapi modal tak dapat dibuka dari workspace. |
| Penerima berdasarkan User ID | DTO `ShareDocumentDto` menerima daftar `userIds` UUID unik; service memvalidasi user aktif, role USER dan department sesuai policy. |
| Dialog/modal sharing | JSX modal ada di `DocumentWorkspace.tsx:2640-3025` (dialog inline, bukan komponen terpisah). Kondisi render membutuhkan `isShareModalOpen`, `selectedDocument` dan `selectedShareVersionId`. State tersebut tidak pernah diaktifkan/diisi pada source saat ini. |
| Tombol Share di Document Workspace | Tidak ditemukan tombol/action yang membuka dialog atau memilih versi. Pemindaian `apps/web/src` untuk `setIsShareModalOpen(true)` hanya menemukan deklarasi state dan pemanggilan `false` saat close. |
| Daftar penerima yang telah diberi akses | Endpoint list dan UI daftar penerima serta revoke ada, tetapi tak terjangkau selama modal tidak bisa dibuka. |
| Revocation | Endpoint DELETE untuk share user tertentu dan endpoint DELETE Share All tersedia; service membatasi revoke pada versi, penerima, serta share aktif terkait. |
| Document-level sharing | Tidak ditemukan endpoint operasi baru yang membuat direct share tanpa versi atau menetapkan global-share pada `Document`. Skema/read policy mendukung legacy `DocumentShare.documentVersionId = null` dan `Document.sharedToAllAt`; perubahan share yang ditemukan sekarang membuat share versi dan mempublikasikan versi. Dukungan baca legacy bukan berarti UI/API mutasi document-level aktif. |
| Version-level sharing | **Tersedia di backend** untuk direct share dan Share to All; seluruh route mutasi/list direct share membawa `:versionId`. F-02 membatasi akses isi versi berdasarkan grant versi, sementara akses shell dokumen dibedakan. |

## 2. Frontend dan penyebab UI tidak terlihat

File utama adalah `apps/web/src/components/dashboard/document-workspace/DocumentWorkspace.tsx`:

- Role pengguna dibaca dari seluruh `user.roles` di sekitar baris 220-234.
- `canManageShareAll` memerlukan role IT_SUPERADMIN atau DOCUMENT_CONTROL **dan** permission `document.share` (baris 240-242).
- `canManageSelectedDocumentShares` memerlukan `document.share`, dokumen terpilih bukan obsolete, dan role IT_SUPERADMIN/DOCUMENT_CONTROL atau USER yang merupakan owner dokumen PERSONAL (baris 299-308).
- State `selectedShareVersionId` dan `isShareModalOpen` dideklarasikan pada baris 322-328.
- Modal hanya dirender bila ketiga prasyarat state terpenuhi (baris 2640-2649). Pilihan Share to All dan Share to Users masing-masing difilter dengan gate di atas (baris 2685-2716).
- Pemanggil API pencarian, daftar penerima, create share, revoke, dan Share All ada sekitar baris 638-929.
- Pencarian pemanggil seluruh `apps/web/src` menemukan **tidak ada** `setIsShareModalOpen(true)` dan **tidak ada** pemanggilan yang menetapkan ID versi selain reset ke `null` pada handler close (baris 2668-2675). Pemindaian komponen document-workspace lain juga tidak menemukan tombol Share atau callback pembuka modal.

Dengan demikian, permission check bukan satu-satunya penyebab. Jika `document.share` tidak ada pada profile, pilihan modal memang akan tersembunyi; namun kondisi sekarang lebih mendasar: tidak ada entry point untuk membuka modal bagi role mana pun, sekalipun permission tersedia. Nilai `user.permissions` yang dipakai frontend juga mencerminkan profile runtime dan mapping database aktif belum diverifikasi.

## 3. Endpoint sharing backend

`DocumentsController` memakai `@UseGuards(JwtAuthGuard, PermissionsGuard)` pada tingkat controller (`apps/api/src/documents/documents.controller.ts:41-42`). Semua enam route berikut memakai `@RequirePermissions('document.share')`:

| Method | Path | Handler/service | Otorisasi service utama |
| --- | --- | --- | --- |
| POST | `/documents/:id/versions/:versionId/shares` | `shareWithUsers` | `assertCanManageDocumentShares`; validasi versi tidak obsolete; penerima aktif ber-role USER; USER owner hanya penerima satu department. |
| GET | `/documents/:id/share-recipients?search=...` | `searchShareRecipients` | `assertCanManageDocumentShares`; hanya user aktif ber-role USER; USER owner dibatasi department; minimal 2 karakter. |
| GET | `/documents/:id/versions/:versionId/shares` | `getDocumentShares` | Actor harus memenuhi hak kelola share; versi harus milik dokumen; hanya share aktif pada versi itu. |
| DELETE | `/documents/:id/versions/:versionId/shares/:userId` | `revokeUserShare` | Actor harus memenuhi hak kelola; revoke hanya grant aktif untuk dokumen/versi/penerima tersebut. |
| POST | `/documents/:id/versions/:versionId/share-all` | `shareAll` | Permission decorator ditambah role check service IT_SUPERADMIN/DOCUMENT_CONTROL; versi obsolete/sudah dipublikasikan ditolak. |
| DELETE | `/documents/:id/versions/:versionId/share-all` | `unshareAll` | Permission decorator ditambah role check service IT_SUPERADMIN/DOCUMENT_CONTROL; hanya publikasi versi target yang dicabut. |

Path/handler/decorator: `apps/api/src/documents/documents.controller.ts:298-419`. Validasi ownership dan role direct share: `apps/api/src/documents/documents.service.ts:3492-3567`; create direct share: `3569-3706`; search/list/revoke: `3709-3873`; Share All/unshare role policy: `4017-4170`.

DTO `apps/api/src/documents/dto/share-document.dto.ts` hanya menerima array `userIds` yang tidak kosong, unik, UUID v4. Tidak ada department ID request yang dijadikan otoritas.

## 4. Kebijakan role saat ini

Penilaian berikut adalah gabungan decorator, source baseline, dan service policy; bukan verifikasi mapping database aktif. Semua operasi tetap memerlukan permission aktif `document.share` di guard.

| Role | Direct Sharing | Share to All | Dasar kebijakan |
| --- | --- | --- | --- |
| IT_SUPERADMIN | Ya, selama memiliki permission; lintas department | Ya, selama memiliki permission | `assertCanManageDocumentShares()` mengakui role enterprise manager; `shareAll()`/`unshareAll()` mengizinkan IT_SUPERADMIN. Baseline source memiliki `document.share` (`rbac-baseline.ts:464`). |
| DOCUMENT_CONTROL | Ya, selama memiliki permission; lintas department | Ya, selama memiliki permission | Sama seperti di atas; baseline source baris 542. |
| DEPARTMENT_HEAD | **Tidak** menurut service saat ini, meskipun permission diberikan | Tidak | Bukan enterprise manager dan bukan USER owner yang memenuhi syarat; akan mendapat Forbidden. Baseline source DEPARTMENT_HEAD baris 613-629 tidak memuat `document.share`. Tidak ada test khusus yang membuktikan department scope untuk sharing DEPARTMENT_HEAD. |
| USER | Ya, hanya owner dokumen PERSONAL miliknya sendiri; hanya penerima aktif ber-role USER di department pemilik | Tidak | Service memeriksa role, workspace, `ownerId`, department actor dari DB; baseline source USER baris 635-647 memuat `document.share`. Share All tetap role gate enterprise. |

Perilaku multiple-role: kode service memeriksa seluruh role actor. Jika actor memiliki `USER` dan `DOCUMENT_CONTROL`, jalur enterprise manager mengizinkan direct share lintas department. Tes policy mencakup gabungan role tersebut. DEPARTMENT_HEAD tidak mendapat akses hanya karena menjadi role tambahan.

Bukti test ada pada `apps/api/test/document-sharing-policy.spec.ts:97-235` (policy USER, department, enterprise manager, Share All dan revoke) dan `apps/api/test/document-sharing-permissions.e2e-spec.ts:104-125` (anon ditolak, `document.read` saja ditolak, `document.share` melewati guard ke controller mock). Tes tersebut tidak menguji klik/tampilan entry point UI dan tidak mencakup DEPARTMENT_HEAD sebagai actor secara khusus. E2E permission memakai service mock sehingga bukan verifikasi DB.

## 5. F-02 version access dan regresi

Service access policy memisahkan shell dokumen dengan isi versi melalui `assertCanAccessDocument()` dan `assertCanAccessDocumentVersion()` (`documents.service.ts:3874-4006`). Version-level direct shares dan Share to All digunakan saat pemeriksaan versi target. Ini konsisten dengan endpoint sharing yang mengikat setiap grant/publikasi ke `versionId`; pencabutan juga hanya mengenai versi tersebut.

Laporan remediation F-04 (`docs/architecture/EDW_PHASE_2C_F04_REMEDIATION.md`) menyebut enam route memerlukan `document.share`, USER owner personal dibatasi department, enterprise manager dipertahankan, dan Share All tetap khusus IT_SUPERADMIN/DOCUMENT_CONTROL. Status tersebut sesuai dengan source yang diperiksa. Laporan F-02 pada `docs/architecture/EDW_PHASE_2C_REMEDIATION_STATUS.md` menyatakan batas akses versi selesai di source, tetapi PostgreSQL nyata belum diverifikasi.

Pemeriksaan source F-05/F-06/F-07/F-08 dan Version Management Read-Only/Master Workflow Master Data Fix tidak menemukan bukti bahwa kebijakan atau route sharing backend diubah oleh pekerjaan tersebut. Namun, pemicu UI yang hilang saat ini berarti perubahan sebelumnya tidak dapat dianggap telah mempertahankan fungsi tombol Share. Tidak dapat ditentukan dari source statis kapan/oleh perubahan mana entry point itu hilang. Mapping permission database aktif untuk USER/IT_SUPERADMIN/DOCUMENT_CONTROL juga belum diverifikasi.

## 6. Rekomendasi

1. Pada implementasi terpisah setelah persetujuan, pulihkan entry point Share pada konteks versi dokumen di Document Workspace. Handler perlu menetapkan dokumen dan version ID yang dipilih, memuat daftar share versi tersebut, lalu membuka modal. Pertahankan gate permission/role/ownership frontend yang ada dan seluruh guard/service checks backend.
2. Jangan mengubah policy DEPARTMENT_HEAD tanpa keputusan bisnis baru. Source saat ini tidak mengizinkannya dan baseline tidak memberi `document.share`.
3. Verifikasi mapping aktif `document.share` secara read-only melalui query SELECT yang aman sebelum menyimpulkan role tertentu gagal karena database; jangan menganggap baseline source sudah diterapkan.
4. Tambahkan component-level test yang membuktikan entry point terlihat bagi role/permission yang tepat, membuka modal untuk versi yang benar, dan tidak muncul untuk role/permission yang tidak sesuai. Pertahankan test backend existing; tambahkan test actor DEPARTMENT_HEAD dan cakupan revoke/version jika policy perlu dipastikan.
5. Validasi PostgreSQL nyata untuk F-02/F-04 tetap tertunda sebagaimana status remediation; audit ini tidak melakukan operasi database.

## 7. Batas cakupan dan validasi

Audit dilakukan read-only terhadap source, DTO, baseline, test dan dokumen remediation. Tidak dijalankan query database, seed, reconcile, migration, ataupun operasi data. Tidak ada file aplikasi yang diubah. Laporan ini adalah satu-satunya file yang dibuat dalam tahap audit.

