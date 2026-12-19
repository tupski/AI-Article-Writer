# Rencana implementasi — Fase 0

## 1. Tujuan dan izin

Pertahankan alur riset, penulisan, dan ekspor. Fase 0 mendokumentasikan baseline. Fase 1 ditutup sesuai catatan di bawah. Fase 2 ditutup dengan verifikasi fitur editorial. Fase 3 (Keyword Intelligence, Analisis SERP, Source Manager, Fact Checker & Evidence Mapping, SEO Content Analyzer, Internal Linking) diimplementasikan pada 19 Desember 2026 dengan izin lokal dan pengujian. Fase 4 belum dimulai.

## 2. Baseline Git dan riwayat

Cabang aktif `main`, status awal bersih, melacak `origin/main` menurut ref lokal; tidak melakukan fetch. HEAD `6526d8122f0c25c9345d72e03a084804a52c0159` — Ignore unverified root environment example. Riwayat lokal sebelumnya: `b5ca47a` melacak aplikasi dan tes; `7c2c2e6` mendokumentasikan setup dan aturan. Penelusuran ref lokal tidak menemukan riwayat dokumen rencana atau path yang cocok dengan `*audit*` huruf kecil. Riwayat sesi induk tidak tersedia dalam konteks; tujuh petunjuk audit dari permintaan dipakai sebagai hipotesis, lalu diperiksa pada sumber lokal.

## 3. Peta aplikasi dan batas kepercayaan

Browser memakai halaman yang dilayani [`server.js`](server.js:640), bukan salinan HTML lain. Browser mengirim permintaan ke API lokal; server menghubungi penyedia pencarian, tujuan ekstraksi, dan router model. Hasil dan keluaran model tetap data tak tepercaya. Pertahankan pagar URL, DNS, redirect, batas respons, sanitasi artikel, dan escaping preview; perubahan UI tidak boleh memindahkan tanggung jawab validasi server ke browser.

## 4. Inventaris 17 kemampuan asal

Daftar ini direkonstruksi dari sumber; daftar induk tidak tersedia untuk pencocokan satu per satu.

| No. | Kemampuan | Bukti |
|---|---|---|
| 1 | Memasukkan topik dan kueri berita terpisah | [Form](public/index.html:70), [invalidasi](public/index.html:544) |
| 2 | Memilih bahasa Indonesia atau Inggris | [Bahasa](public/index.html:95) |
| 3 | Memilih gaya dan sudut pandang | [Opsi](public/index.html:99) |
| 4 | Menetapkan target kata dan instruksi tambahan | [Form](public/index.html:110) |
| 5 | Mengatur umur berita dan memilih menulis tanpa riset | [Filter](public/index.html:114), [toggle](public/index.html:127) |
| 6 | Mencari, mengetik manual, dan memuat ulang model | [Picker](public/index.html:327), [keyboard](public/index.html:347) |
| 7 | Memilih sampai lima skill penulisan | [Skill](public/index.html:121), [validasi](server.js:383) |
| 8 | Mencari berita dengan indikator penyedia atau cadangan | [Status riset](public/index.html:421) |
| 9 | Meninjau metadata dan memilih sumber, lima awal tercentang | [Daftar berita](public/index.html:386) |
| 10 | Mengekstrak isi sumber dengan cadangan judul atau cuplikan | [Pemetaan](public/index.html:453), [materi](server.js:427) |
| 11 | Menulis artikel lewat stream, menampilkan hasil dan peringatan | [Stream](public/index.html:507) |
| 12 | Memperpanjang artikel yang sedang diedit | [Payload](public/index.html:463), [aksi](public/index.html:609) |
| 13 | Menghentikan stream aktif | [Abort](public/index.html:460), [Stop](public/index.html:543) |
| 14 | Mengedit, melihat preview Markdown, dan menghitung kata isi | [Panel](public/index.html:137), [penghitung](public/index.html:165) |
| 15 | Menyalin Markdown saat ini dengan cadangan clipboard | [Salin](public/index.html:547) |
| 16 | Mengunduh Markdown dengan nama turunan judul | [Unduh](public/index.html:572) |
| 17 | Menyimpan dan memulihkan draf serta preferensi lokal | [Draf](public/index.html:580), [model](public/index.html:372), [skill](public/index.html:230) |

## 5. Temuan fungsional dan bukti

| ID | Status dan dampak | Perbaikan dan kriteria lulus |
|---|---|---|
| F1 | Terverifikasi statis. Endpoint model mengirim HTTP 200 dengan daftar kosong dan properti error saat gagal; UI hanya membaca daftar dan menghapus status gagal. [Server](server.js:675), [browser](public/index.html:332). | Tangani error walau HTTP 200; bedakan daftar kosong yang sah dari kegagalan; entri manual dan muat ulang tetap bekerja. |
| F2 | Terverifikasi statis. Topik dan kueri mengosongkan hasil, tetapi perubahan bahasa, umur berita, dan toggle tidak menerapkan kebijakan cache; hasil lama dapat dipakai kembali. [Handler](public/index.html:544), [filter tersimpan](public/index.html:580), [konsumsi cache](public/index.html:448). | Kunci hasil dengan snapshot kueri efektif, bahasa, umur, dan kebijakan toggle; abaikan respons terlambat; jangan bawa centang dari kunci berbeda. |
| F3 | Terverifikasi statis. UI memilih dari seluruh daftar dan mengirim semua pilihan; ekstraksi dan generasi masing-masing mengambil paling banyak delapan. [Daftar](public/index.html:389), [payload](public/index.html:453), [ekstraksi](server.js:691), [generasi](server.js:269). | Tampilkan jumlah dan batas delapan; pertahankan default lima; cegah pilihan kesembilan dengan pesan jelas; uji urutan pemetaan hasil. |
| F4 | Terverifikasi statis. Mode sibuk memperlihatkan Stop, tetapi controller baru dibuat setelah pencarian dan ekstraksi; Stop sebelum tahap itu tidak berpengaruh. [Tampilan](public/index.html:160), [urutan](public/index.html:448), [handler](public/index.html:543). | Buat controller per operasi sebelum permintaan pertama; teruskan sinyal ke tiap tahap browser; cegah pembaruan usang dan pertahankan draf. Penghentian pekerjaan upstream perlu verifikasi tersendiri. |

## 6. Temuan keamanan dan tingkat keparahan

| ID | Bukti dan batas dampak | Tingkat / tindak lanjut |
|---|---|---|
| S1 | Terverifikasi statis: pesan koneksi dan potongan badan router masuk ke respons klien; endpoint model mengirim pesan error; handler 500 juga meneruskan pesan exception. Batas upstream/server ke pemanggil API. [Generasi](server.js:519), [model](server.js:677), [500](server.js:702). | **Rendah** untuk paparan diagnostik internal yang ditunjukkan kode. Kebocoran rahasia tidak terbukti. Gunakan pesan publik aman, simpan diagnostik terbatas dan tersanitasi di server; tes marker sintetis tidak muncul di respons. |
| S2 | Kunci limiter memakai alamat socket dan menerapkan batas per alamat; bila proxy menggabungkan klien, mereka berpotensi berbagi kuota auth dan mengalami 429. [Limiter](server.js:628), [pemanggil](server.js:658), [tes per IP](test/router.test.js:29). | **Perlu validasi; belum diberi severity.** Topologi dan konfigurasi proxy tidak diketahui. Tinjau kebijakan identitas dari proxy tepercaya dan batas agregat; jangan mempercayai header forwarding dari klien tanpa kontrol deployment. |
| S3 | Browser menyimpan password aplikasi di penyimpanan persisten origin dan memakainya untuk header auth. [Baca](public/index.html:157), [pakai dan simpan](public/index.html:213). | **Informasional** untuk persistensi yang terkonfirmasi. Akses pihak lain atau XSS tidak terbukti. Hapus penyimpanan persisten password dan migrasikan dengan menghapus kunci lama; pertahankan prompt dan preferensi nonrahasia. |

## 7. Kontrak kompatibilitas DOM

- Pertahankan ID form `topic`, `query`, `model`, `lang`, `tone`, `angle`, `words`, `days`, `notes`, `useSearch`, `writingSkills`, `skillOptions`, dan pengait picker seperti `reloadModels`. Pertahankan asosiasi label, role combobox/listbox, navigasi keyboard, dan dukungan entri manual. [Form](public/index.html:70), [event picker](public/index.html:347).
- Pertahankan `btnSearch`, `btnGen`, `btnExtend`, `btnStop`, `status`, dan `results`; pilihan sumber tetap punya label dan indeks pemetaan stabil. [Aksi](public/index.html:126), [hasil](public/index.html:386).
- Pertahankan `tabEdit`, `tabPreview`, `out`, `preview`, `btnCopy`, `btnDl`, dan `count`; preview bersumber dari editor, dan ekspor mengambil Markdown editor. Pertahankan posisi scroll jika pengguna sedang membaca bagian sebelumnya. [Panel](public/index.html:137), [scroll](public/index.html:430).
- Pertahankan format draf, migrasi META lama, serta kunci model dan skill. Penghapusan kunci password lama adalah perubahan keamanan yang disengaja. [Draf](public/index.html:580), [tes migrasi](test/router.test.js:103).

## 8. Kontrak kompatibilitas API

| Rute | Baseline yang harus dijaga |
|---|---|
| GET `/api/config` | Publik; `model`, `needsPassword`, `searxng`. [Server](server.js:655) |
| GET `/api/skills` | Daftar skill dengan ID, label, deskripsi, opsi italics, diagnostik. [Server](server.js:665) |
| GET `/api/models` | Daftar ID model; error HTTP 200 saat gagal saat ini. Klien harus tahan terhadap bentuk lama; perubahan status HTTP harus serempak dan teruji. [Server](server.js:670) |
| POST `/api/search` | Kueri, bahasa, umur; hasil, penyedia, indikator fallback dan diagnostik yang aman bila ada. [Server](server.js:686), [klien](public/index.html:418) |
| POST `/api/extract` | `urls` ke `results` secara berurutan, maksimum delapan; sumber gagal tetap dapat memakai cuplikan. [Server](server.js:691), [klien](public/index.html:453) |
| POST `/api/generate` | Topik, model, sumber, skill, opsi artikel; perpanjangan membawa `mode` dan artikel saat ini. Pertahankan SSE status, delta, hasil akhir, error dan penghentian stream. [Payload](public/index.html:463), [parser](public/index.html:507) |

Pertahankan header `X-App-Password` serta pemisahan 401/429. Jangan kembalikan data internal dalam pesan publik. Pertahankan script sanitasi yang dilayani server. [Auth](server.js:658), [script](public/index.html:153).

## 9. Kontrak desain

Urutan visual: topik dan model, opsi riset dan penulisan, aksi utama, sumber, lalu editor/preview dan ekspor. Gunakan satu aksi utama yang jelas; Stop tampil ketika dapat membatalkan operasi. Tampilkan keadaan awal, memuat model, mencari, tanpa hasil, gagal, ekstraksi, stream, dihentikan, dan selesai tanpa menghapus draf. Gunakan pesan yang menjelaskan tindakan selanjutnya. Pertahankan fokus terlihat, label programatik, urutan Tab sesuai urutan visual, dan pengumuman status tanpa mengambil fokus. Target desain: kontras teks normal minimal 4,5:1; elemen kontrol dan fokus minimal 3:1; target sentuh minimum 24 × 24 CSS px dengan 44 × 44 sebagai sasaran; tanpa scroll horizontal halaman. Teks model, judul, dan status panjang harus membungkus atau terpotong tanpa kehilangan akses ke nilai lengkap.

## 10. Matriks responsif enam lebar

Lebar CSS px untuk Fase 1: 320, 375, 768, 1024, 1280, dan 1440. Semua baris harus diuji dengan keyboard, data panjang, dan minimal keadaan awal, sibuk, gagal, selesai.

| Lebar | Fokus verifikasi | Status |
|---|---|---|
| 320 | Satu kolom, tombol membungkus, tidak ada overflow; editor dan Stop dapat dijangkau | Belum diuji |
| 375 | Picker model dan daftar sumber mudah disentuh; pilihan kesembilan dijelaskan | Belum diuji |
| 768 | Grid dapat mengalir ulang; label, fokus, dan urutan baca tetap benar | Belum diuji |
| 1024 | Editor dan preview tetap terbaca; menu model tidak terpotong | Belum diuji |
| 1280 | Status panjang tidak menutupi aksi; tab dan ekspor tetap jelas | Belum diuji |
| 1440 | Lebar baca terkendali; hasil stream tidak merebut scroll pengguna | Belum diuji |

## 11. Matriks pengujian perilaku

| Cakupan | Fixture dan syarat lulus |
|---|---|
| F1 / S1 | Router tiruan: kosong sah, error pada HTTP 200, error upstream berisi marker sintetis; pesan dibedakan dan marker tidak terlihat. |
| F2 | Respons lama selesai setelah filter berubah; hanya snapshot terbaru dapat dipilih atau ditulis. Uji mode tanpa riset dan pengaktifan ulang. |
| F3 | Pilih 0, 5, 8, 9; cek batas UI, urutan hasil, cuplikan cadangan, dan batas server. |
| F4 | Stop saat pencarian, ekstraksi, dan stream; perintah lama tidak dapat menimpa status atau draf operasi baru. |
| S2 / S3 | Tes limiter per identitas sintetis dan tinjauan konfigurasi tepercaya sebelum kebijakan proxy; muat ulang browser dengan password dummy untuk menguji prompt dan penghapusan kunci lama. |
| Regresi | Model keyboard/manual; skill ≤5; draf lama/rusak; generate dan extend; preview aman; hitung kata isi; copy/unduh; scroll mengikuti stream hanya dekat bagian bawah. |

Tes yang sudah ada mencakup DNS/transport tiruan dan redirect [ekstraksi](test/extract.test.js:34), limiter per IP [auth](test/router.test.js:29), SSE tiruan [router](test/router.test.js:122), dan [skill](test/skills.test.js:8). Daftar ini menunjukkan cakupan sumber tes, bukan hasil lulus. Jalankan `npm test` pada fase implementasi di sandbox lokal dengan lingkungan kosong berisi nilai dummy, tanpa egress, dan dengan batas sumber daya.

## 12. Empat fase dan gerbang

| Fase | Izin dan ruang lingkup | Gerbang keluar |
|---|---|---|
| 0 — Rencana | Tugas ini; baseline Git, verifikasi statis, dokumen. | Diff terbatas pada dokumen dan gap dicatat. |
| 1 — Stabilkan | Satu-satunya fase implementasi yang diizinkan; kerjakan F1–F4, redaksi S1, dan penghapusan penyimpanan password S3. S2 sebatas validasi kebijakan lokal, tanpa menebak deployment. | Regresi tiruan lulus, kontrak DOM/API tetap, diff sempit, draf aman setelah batal. |
| 2 — Desain responsif | Diizinkan. [Halaman yang dilayani](public/index.html:96) memperbesar target sentuh, memperjelas batas kontrol, dan menyesuaikan editor serta navigasi untuk layar sempit. | `npm test`: 41/41 pada run handoff Fase 2. Gerbang browser untuk enam lebar, keyboard, kontras, dan keadaan UI belum ditutup. |
| 3 — Pengerasan dan serah terima | Belum diizinkan; keputusan proxy berbasis bukti, regresi menyeluruh, sinkronisasi README. | Bukti deployment yang aman, matriks lengkap, dan persetujuan pemilik. |

## 13. Celah verifikasi dan penghambat

- Judul 14 bagian asli, daftar 17 kemampuan asli, dan angka enam lebar yang dirujuk tidak tersedia; penamaan, pengelompokan, dan lebar di dokumen ini adalah baseline usulan, bukan klaim cocok dengan dokumen induk.
- Tidak ada hasil runtime, tangkapan layar, pengukuran kontras, atau pengujian enam lebar. Fase 0 bersifat statis; sandbox eksekusi target tidak ditetapkan, sehingga tes dan server tidak dijalankan.
- Dampak proxy terhadap pengguna berbeda, pembatalan kerja upstream, isi diagnostik aktual, dan kemampuan pihak lain membaca password lokal belum terbukti. Verifikasi dengan konfigurasi yang sudah disanitasi dan fixture sintetis pada fase berizin; tidak perlu endpoint aktif.
- Indeks pencarian semantik gagal; pemeriksaan dilanjutkan dengan pembacaan sumber lokal. Audit ini terbatas pada temuan dan kontrak yang dicatat; tidak menyatakan seluruh repositori bebas masalah.

## Hasil terverifikasi Fase 1

- `npm test` pada Node.js v24.22.2: 39 lulus, 0 gagal, 0 dilewati. Fixture stream menyediakan pengendali pembatalan seperti jalur browser.
- `npm start` pada port 38419: halaman utama mengembalikan HTTP 200 dan memuat judul AI Editorial Studio. Pemeriksaan ini tidak memanggil router atau penyedia riset.
- `git diff --check` tidak menemukan kesalahan spasi pada berkas terlacak. Dokumen rencana tetap tidak terlacak, seperti sebelum perubahan.
- Chrome headless menghasilkan enam PNG (320, 375, 768, 1024, 1280, dan 1440 × 1000 px) dari HTML/CSS lokal tanpa skrip. Dimensi PNG diperiksa. Inspeksi visual, perilaku browser, dan verifikasi keyboard masih tertunda.

### Tindak lanjut regresi pembatalan Fase 1

- Generate dan extend tetap menampilkan potongan SSE langsung. Selama potongan tampil, autosave dan `pagehide` menyimpan draf sebelum potongan pertama. Stop mengembalikan teks dan memperbarui hitungan serta preview; saat selesai, artikel final disimpan normal. [Render dan pemulihan](public/index.html:629), [penyimpanan](public/index.html:729).
- Node.js v24.22.2: `npm test` 41 lulus, 0 gagal, 0 dibatalkan, 0 dilewati. Dua regresi baru memeriksa teks langsung, autosave tertunda, penyimpanan saat keluar sebelum pembatalan selesai, dan pemulihan untuk generate dan extend. [Tes](test/router.test.js:180).
- Chrome headless, fixture loopback: Stop saat SSE untuk generate dan extend mempertahankan draf di editor, penyimpanan lokal, dan setelah reload. Generate selesai menyimpan artikel final. Stop saat pencarian membatalkan permintaan tiruan, menampilkan status berhenti, dan mempertahankan draf.
- Chrome: error model pada HTTP 200 tampil; muat ulang daftar tiruan, ArrowDown/Enter memilih model, Escape menutup daftar. Drawer pada 320, 375, dan 768 px: Enter membuka, fokus pindah ke tombol tutup, Tab masuk tautan, Escape menutup dan fokus kembali ke pembuka. Tombol pembuka difokuskan oleh fixture sebelum Enter.
- Editor terisi pada 320, 375, 768, 1024, 1280, dan 1440 × 1000 px: 6/6 tanpa overflow horizontal halaman maupun editor; isi panjang dapat digulir vertikal di editor.
- Verifikasi independen setelah patch rollback: Node.js v24.22.2, 41 tes lulus, 0 gagal, 0 dibatalkan, 0 dilewati. `git diff --check` tidak menemukan kesalahan spasi pada berkas terlacak; tidak ada perubahan staged.
- Mock Chrome sebelumnya mengamati Stop saat ekstraksi dan alur Extend sebelum patch rollback. Uji ulang Chrome setelah patch berhenti sebelum halaman fixture siap; Stop saat ekstraksi, penyelesaian Extend, dan fokus belum terverifikasi ulang.
- Rasio kontras dihitung dari warna CSS: teks redup terhadap latar halaman/panel 5,34/5,83 (terang) dan 6,95/6,32 (gelap); teks tombol utama 5,12 dan 6,94; garis fokus terhadap latar sampel 4,69 (halaman terang) dan 6,07 (panel gelap). Ini pemeriksaan pasangan warna terpilih; inspeksi visual dan audit aksesibilitas penuh masih terbuka.
- Pembatalan kerja upstream, perangkat fisik dan browser lain, layanan eksternal, serta perilaku proxy deployment belum diverifikasi. Fase lanjutan tidak dikerjakan.

### Gerbang Fase 1: catatan historis sebelum penutupan

Baseline Git lokal: `main` mengikuti `origin/main`, HEAD `6526d81`, tanpa fetch. Perubahan awal tidak staged pada [README](README.md), [halaman browser](public/index.html), dan [tes router](test/router.test.js). Dokumen rencana sudah tidak terlacak. Hasil berikut memperbarui bukti historis di atas.

| Kontrol | Klasifikasi dan status | Bukti dan batas |
|---|---|---|
| S3: penyimpanan password | Perbaikan kode belum fixed — **FAIL** | Password masih dibaca dan ditulis ke penyimpanan persisten origin; migrasi penghapusan belum ada. [Baca](public/index.html:229), [kirim dan simpan](public/index.html:306). Tidak ada akses kredensial. |
| S1: diagnostik upstream | Perbaikan kode belum fixed — **FAIL** | Generate meneruskan pesan exception dan potongan badan upstream; endpoint model dan handler 500 juga mengirim pesan exception. [Generate](server.js:515), [model](server.js:668), [500](server.js:700). Error stream terputus sudah generik [di server](server.js:578). Penanganan error HTTP 200 [di browser](public/index.html:426) bukan redaksi API. |
| S2: limiter proxy | Konfigurasi dan arsitektur — **NOT VERIFIED** di deployment | Limiter per proses memakai IP socket, dengan 10 kegagalan per 60 detik; membedakan 401 dan 429. Beberapa klien dapat berbagi kuota di balik proxy. Perlu kebijakan identitas tepercaya dan kuota lintas proses bila relevan. [Limiter](server.js:616), [rute](server.js:658), [fixture](test/router.test.js:29), [panduan](README.md:35). |
| SSRF ekstraksi | Arsitektur — **PASS** untuk pagar sumber | HTTP(S) tanpa kredensial URL, pemeriksaan semua alamat DNS, koneksi dipatok ke alamat tervalidasi, redirect diperiksa ulang. Batas 8 detik, tiga redirect, respons HTML dan 1,5 MB. [Alamat](server.js:166), [DNS dan koneksi](server.js:191), [respons](server.js:221), [fixture](test/extract.test.js:34). Egress deployment **NOT VERIFIED**. |
| Kunci API router | Arsitektur dan konfigurasi — **PASS** untuk alur sumber | Kunci berasal dari konfigurasi server; dikirim sebagai Bearer ke router yang dikonfigurasi operator. Konfigurasi publik tidak memuat kunci. [Konfigurasi](server.js:13), [Generate](server.js:501), [model](server.js:668), [API publik](server.js:654). Penyimpanan, TLS dan rotasi aktual **NOT VERIFIED**. |
| Validasi input | Arsitektur — **PASS** untuk pagar yang dicatat | Parsing JSON dengan batas 1 MB, normalisasi pencarian, maksimal delapan URL, topik dan model wajib, Extend butuh artikel string, maksimal lima skill dikenal. [Badan](server.js:473), [rute](server.js:681), [Generate](server.js:490), [skill](server.js:381). Validasi tipe seluruh payload **NOT VERIFIED**; sumber memakai koersi dan default. |
| Sanitasi | Arsitektur — **PASS** untuk kontrol sumber | Ekstraksi menghasilkan teks terbatas; sanitasi Markdown menerapkan aturan editorial, bukan sanitizer HTML umum. Preview melakukan escaping; model dan hasil riset dirender sebagai teks, tautan hasil dibatasi HTTP(S) tanpa kredensial. [Ekstraksi](server.js:249), [Markdown](server.js:287), [preview](public/index.html:266), [model](public/index.html:397), [hasil](public/index.html:498). SSE tanpa enforcement dapat meneruskan stream upstream [di server](server.js:529). Audit DOM menyeluruh **NOT VERIFIED**. |

| Gerbang | Status | Bukti dan batas |
|---|---|---|
| F1: model | **PASS** untuk cek sebelumnya; **NOT VERIFIED** untuk ulang terbaru dan kontrak lengkap | Fixture sebelumnya: error HTTP 200, reload, ArrowDown/Enter dan Escape. Entri manual dan daftar kosong sah belum dikonfirmasi di bukti terbaru. |
| F2: filter usang | **PASS** pada mock terbaru; **NOT VERIFIED** untuk semua kombinasi | Laporan Chrome independen mengonfirmasi filter usang. Matriks bahasa, umur dan toggle belum lengkap. |
| F3: cap dan pemetaan | **PASS** untuk pagar sumber; **NOT VERIFIED** untuk seluruh matriks runtime | Cek cap sebelumnya tidak dihitung sebagai cek terbaru. [UI](public/index.html:481) dan [ekstraksi](server.js:690) membatasi delapan; [Generate](server.js:269) juga membatasi delapan. Bukti lengkap 0/5/8/9, urutan dan fallback belum tercatat. |
| F4: Generate, Extend, Stop dan pemulihan | **PASS** pada mock Chrome independen terbaru yang dilaporkan | Generate dan Extend normal; Stop saat pencarian, ekstraksi, Generate SSE dan Extend SSE; pemulihan lulus. Bukti sebelumnya juga mencakup rollback editor, autosave dan reload untuk SSE. Pembatalan upstream **NOT VERIFIED**. |
| Skill dan Markdown | **PASS** untuk alur skill dan unduhan exact; **FAIL** untuk kesamaan byte clipboard | Laporan terbaru: clipboard berbeda hanya pada LF versus CRLF Windows. |
| Drawer dan aksesibilitas | **PASS** untuk drawer keyboard sebelumnya; **NOT VERIFIED** untuk ulang terbaru dan audit penuh | 320/375/768 px: Enter, perpindahan fokus, Tab, Escape dan pengembalian fokus lulus sebelumnya. Kontras hanya dihitung untuk pasangan sampel; target sentuh dan urutan fokus lengkap belum diperiksa. |
| Enam lebar | **PASS** untuk cek overflow sebelumnya; **NOT VERIFIED** untuk inspeksi visual | Laporan terbaru: enam PNG di subdirektori TEMP phase1-qa-abrXQf, pada 320/375/768/1024/1280/1440 px. PNG belum dilihat. Perangkat fisik, browser lain dan semua keadaan UI belum dikonfirmasi. |
| Tes, sintaks, HTTP dan diff | **PASS** menurut bukti terbaru yang dilaporkan | 41 tes lulus; sintaks, HTTP 200 lokal, dan diff lulus. Tidak diulang dalam subtugas dokumentasi. HTTP 200 halaman utama tidak membuktikan semua resource reload berhasil. |
| Reload 404 | **NOT VERIFIED** | Satu 404 dilaporkan; resource, penyebab dan dampak belum diketahui. |
| Kontrak DOM/API dan regresi lainnya | **NOT VERIFIED** secara menyeluruh | Bukti parsial untuk SSE, rollback dan ekspor. Draf lama/rusak, preview runtime, hitung kata, scroll serta kecocokan lengkap kontrak belum terbukti. |
| S1 dan S3 | **FAIL** | Redaksi diagnostik dan penghapusan penyimpanan password belum selesai; hasil fixture khusus belum dapat diklaim. |
| Deployment aktif | **BLOCKED** | Konfigurasi deployment tersanitasi belum tersedia. Probe, akses rahasia dan panggilan eksternal di luar izin. Perilaku proxy, egress, TLS dan SSE produksi belum ditetapkan. |

Fase 1 **DITUTUP** atas arahan pemilik. Pemilik melaporkan **41/41 PASS** untuk satu run verifikasi. Hasil itu hanya berlaku untuk run tersebut; audit Fase 1 tidak diulang. Temuan historis di atas tidak dinyatakan lulus secara retroaktif.

Backlog verifikasi:

- Inspeksi visual pada 320, 375, 768, 1024, 1280, dan 1440 CSS px.
- Identifikasi resource yang mendapat HTTP 404 saat reload serta dampaknya.
- Verifikasi keadaan gagal dan pemulihan, termasuk model, pencarian, ekstraksi, dan stream.

## Implementasi Fase 3

Izin: implementasi lokal, pengujian otomatis, pembaruan dokumen. Tidak ada checkout, reset, clean, stash, worktree, commit, atau push; perubahan dan staging existing dipertahankan.

Audit dokumentasi 19 Desember 2026: bagian ini disinkronkan ulang terhadap `server.js`, `public/index.html`, dan `test/phase3.test.js` pada working tree saat itu. Tidak ada kode, tes, atau kontrak API yang diubah. Klaim yang tidak cocok dengan kode dikoreksi dan dicatat di akhir bagian ini.

### Ruang lingkup yang dikerjakan

| Fitur | Status | Implementasi | Bukti kode |
|---|---|---|---|
| Keyword Intelligence | Terimplementasi; 3 tes otomatis | Frekuensi kata/frasa dari topik, kueri, catatan, kerangka, suara merek, sumber terpilih, hasil SERP, dan draf; celah dan kemunculan tinggi; tanpa metrik volume | [`analyzeKeywords()`](server.js:787); `btnKeywords` [markup](public/index.html:248), [handler](public/index.html:1195) |
| Analisis SERP | Terimplementasi; 2 tes otomatis | Memakai `searchNews()` existing, merangkum provider, domain, mesin, tanggal, kecocokan kueri, dan hasil | [`analyzeSerpData()`](server.js:869); `btnSerp` [markup](public/index.html:254), [handler](public/index.html:1209) |
| Source Manager | Terimplementasi; 9 tes otomatis | Ekstraksi ulang lewat `extractOne()` dengan pagar URL, batas 8, deteksi duplikat, status per sumber, cadangan judul/cuplikan | [`manageSources()`](server.js:949); `btnSourceReview` [markup](public/index.html:260), [handler](public/index.html:1217) |
| Fact Checker & Evidence Mapping | Terimplementasi; 3 tes otomatis | Klaim kalimat, pencocokan kata/angka ke judul, cuplikan, atau isi sumber, status didukung/sebagian/tanpa bukti | [`analyzeFacts()`](server.js:1068); `btnFacts` [markup](public/index.html:300), [handler](public/index.html:1239) |
| SEO Content Analyzer | Terimplementasi; 2 tes otomatis | Judul, EXCERPT, panjang, subjudul, kata kunci, kalimat, paragraf, cakupan kerangka, istilah suara merek | [`analyzeSeo()`](server.js:1189); `btnSeo` [markup](public/index.html:294), [handler](public/index.html:1225) |
| Internal Linking | Terimplementasi; 5 tes otomatis | Kandidat `URL \| anchor` internal tervalidasi, pencarian anchor di luar rentang terlindungi, penerapan setelah persetujuan | [`analyzeLinks()`](server.js:1365), [`p3ApplyLinks()`](public/index.html:1184); `btnLinks` [handler](public/index.html:1249); `btnApplyLinks` [markup](public/index.html:311), [handler](public/index.html:1261) |

### Arsitektur dan integrasi

- Satu rute baru `POST /api/analysis` dengan aksi `keywords`, `serp`, `sources`, `facts`, `seo`, dan `links`; aksi tak dikenal ditolak 400. Rute lama tidak diubah. [Handler `phase3()`](server.js:1414), [wiring rute](server.js:1526), [pemanggil klien](public/index.html:1048)
- Fitur memakai provider pencarian `searchNews()` dan `extractOne()` existing; tidak ada URL, metrik, atau bukti baru yang dibuat. [Pencarian](server.js:135), [ekstraksi](server.js:257)
- Integrasi Phase 2: panel membaca kolom Brief yang sama, yaitu `topic`, `query`, `notes`, `brandVoice`, `outline`, `sitePreset`, `words`, `days`, dan `lang`, serta `focusKeyword` di Draf. Internal Linking memakai `sitePreset` sebagai domain cadangan. Penerapan tautan memakai `changeArticle()`, sehingga versi sebelumnya masuk riwayat versi Phase 2. [Brief](public/index.html:180), [domain](public/index.html:182), [`changeArticle()`](public/index.html:902), [`rememberVersion()`](public/index.html:892)
- Gerbang draf-stale: snapshot `#out` diambil sebelum permintaan; bila draf berubah, hasil keywords, SEO, facts, dan links diabaikan. Aksi SERP dan sources tidak memakai snapshot karena hasilnya tidak mengubah draf. [`p3ArticleStale()`](public/index.html:1044), [keywords](public/index.html:1204), [SEO](public/index.html:1234), [facts](public/index.html:1244), [links](public/index.html:1256)
- Pembatalan memakai `state.ctrl` dan indikator sibuk yang sama dengan alur tulis; tombol panel ikut dinonaktifkan saat operasi berjalan. [Guard](public/index.html:763), [tombol panel](public/index.html:355), [`p3Request()`](public/index.html:1048)
- Pemeriksaan URL tidak berubah: `webUrl()` menolak protokol non-HTTP(S) dan kredensial; `extractOne()` mempertahankan pagar DNS, redirect, ukuran, dan waktu. Internal Linking memvalidasi host internal terhadap domain yang dimasukkan pengguna. [`webUrl()`](server.js:52), [`p3LinkCandidates()`](server.js:1303)
- Tidak ada HTML tak tepercaya yang dimasukkan ke DOM: panel memakai `textContent` dan elemen programatik; tautan dibatasi `http(s)` tanpa kredensial. [`p3El()`](public/index.html:1005), [`p3SafeHref()`](public/index.html:1037)

### Automated test yang ditambahkan

[`test/phase3.test.js`](test/phase3.test.js:1) berisi 26 tes: keywords 3 (termasuk gerbang stale saat permintaan), SERP 2, sources 9, facts 3, SEO 2 (satu unit, satu lewat rute), links 5 (termasuk `p3ApplyLinks()` dan penerapan lewat klik), gerbang stale umum 1, dan rute aksi tak dikenal 1. Fixture memakai `searchNews` dan `extractOne` tiruan tanpa panggilan keluar; tes klien memotong kode [`public/index.html`](public/index.html:1004) dan menjalankannya di VM.

Run audit pada Node.js v24.22.2: `npm test` menghasilkan 73 tes, 73 lulus, 0 gagal, 0 dibatalkan, 0 dilewati. Angka itu mencakup seluruh suite, bukan hanya Phase 3.

### Batas provider eksternal dan cakupan

- Volume pencarian, kesulitan, peringkat absolut, dan otoritas domain tidak tersedia dari penyedia; aplikasi tidak mengarang angka itu. Setiap respons analisis membawa catatan eksplisit. [`analyzeKeywords()`](server.js:865), [`analyzeSeo()`](server.js:1282)
- `position` pada hasil SERP adalah urutan hasil yang dikembalikan penyedia (indeks 1..n setelah penyaringan URL tidak valid), bukan peringkat absolut di mesin pencari. [Penomoran](server.js:886), [label UI](public/index.html:1096)
- Pemetaan fakta berbasis kecocokan leksikal kata dan angka; tidak ada verifikasi kebenaran independen dan tidak ada penalaran semantik. [Catatan](server.js:1161)
- Tidak ada integrasi CMS, penerbitan, atau webhook; keluaran tetap Markdown yang disalin atau diunduh pengguna. Pencarian kode tidak menemukan rujukan CMS, WordPress, webhook, atau publish di `server.js`, `public/index.html`, tes, maupun dokumen.
- Halaman memakai elemen `dialog` untuk navigasi seluler dan `replaceChildren`/`AbortSignal` di alur tulis serta panel Phase 3; fallback lama tidak ditambahkan karena target halaman yang dilayani. [Dialog](public/index.html:153), [`guarded()`](public/index.html:763)

### Backlog

- Verifikasi browser interaktif dan enam lebar untuk panel Phase 3 belum dijalankan; bukti saat ini adalah tes otomatis dan smoke test HTTP `/api/analysis`.
- Smoke test terhadap provider pencarian dan target ekstraksi nyata belum dicatat; semua tes Phase 3 memakai tiruan.
- Integrasi CMS/penerbitan, verifikasi kebenaran independen, dan metrik SEO eksternal belum direncanakan sebagai fitur.
- Temuan Fase 1 yang masih terbuka (S1 redaksi diagnostik, S3 penyimpanan password, keputusan proxy S2, matriks UI) tetap terbuka dan tidak berubah oleh Phase 3.
- Fase 4 belum dimulai.

### Koreksi klaim terhadap kode

Klaim berikut ada di draf dokumentasi sebelumnya dan tidak sesuai sumber, sehingga diperbaiki:

- Nomor baris bukti kode meleset. `analyzeKeywords()` ada di [server.js:787](server.js:787) sesuai, tetapi `manageSources()` di [server.js:949](server.js:949) (bukan 942), `analyzeFacts()` di [server.js:1068](server.js:1068) (bukan 1043), `analyzeSeo()` di [server.js:1189](server.js:1189) (bukan 1164), dan `analyzeLinks()` di [server.js:1365](server.js:1365) (bukan 1340). Rute `/api/analysis` ada di [server.js:1526](server.js:1526) dengan handler [`phase3()`](server.js:1414), bukan 1389/1501.
- Bukti UI menunjuk nomor baris yang salah. Tombol `btnKeywords`, `btnSerp`, `btnSourceReview`, `btnSeo`, `btnFacts`, dan `btnLinks` ada di markup [248](public/index.html:248), [254](public/index.html:254), [260](public/index.html:260), [294](public/index.html:294), [300](public/index.html:300), dan [310](public/index.html:310); handler-nya di [1195](public/index.html:1195), [1209](public/index.html:1209), [1217](public/index.html:1217), [1225](public/index.html:1225), [1239](public/index.html:1239), dan [1249](public/index.html:1249). `btnApplyLinks` ada di markup [311](public/index.html:311) dengan handler [1261](public/index.html:1261), sedangkan `p3ApplyLinks()` di [1184](public/index.html:1184).
- Draf lama menyebut Panel memakai `replaceChildren` dan `AbortSignal` tanpa bukti eksplisit; sudah diganti dengan rujukan elemen `dialog` dan [`guarded()`](public/index.html:763).
- Draf lama tidak mencantumkan angka tes aktual, status per fitur, gerbang stale per aksi, dan integrasi kolom Brief Phase 2; semuanya ditambahkan di atas berdasarkan sumber.
- Draf lama menyebut "rute lain tidak berubah" tanpa bukti; klaim dipertahankan hanya untuk rute API lama yang masih dilayani [server.js:1483](server.js:1483) sampai [server.js:1530](server.js:1530), dan tidak diklaim sebagai perubahan nol pada baris lain.

## Verifikasi fitur editorial Fase 2

Preset per domain, suara merek, kerangka AI yang bisa diedit, alternatif judul, revisi paragraf, dan pembukaan versi tersedia di [editor](public/index.html:798). Aksi editorial memakai [endpoint server](server.js:641); Generate meneruskan suara merek dan kerangka ke prompt. Preset dan versi tersimpan di browser.

Bukti terbaru: `npm test` lulus 47/47, termasuk enam tes editorial. Router mock mencakup kerangka, suara merek, alternatif judul, dan validasi revisi. Tes browser berbasis VM memeriksa preservasi teks di luar paragraf, pengabaian data lokal rusak, pemuatan preset terpisah per domain setelah reload simulasi, dan pembukaan versi sambil menyimpan draf saat ini. Halaman lokal pada port 38419 mengembalikan HTTP 200. Smoke check browser interaktif dan router nyata belum dijalankan.

## 14. Checklist serah terima

- [x] Catat cabang, status awal, HEAD, dan batas riwayat yang tersedia sebelum edit.
- [x] Cocokkan tujuh petunjuk dengan jalur sumber dan pisahkan tingkat keamanan dari dampak yang belum terbukti.
- [x] Inventarisasi 17 kemampuan, kontrak DOM/API, enam lebar, dan gerbang empat fase.
- [x] Tinjau diff dokumen: satu berkas baru, 129 baris; tidak ada perubahan staged atau perubahan pada berkas terlacak.
- [ ] Fase 1: tambah fixture regresi, verifikasi perilaku, dan catat hasil tes sebenarnya.
- [x] Fase 1 ditutup; hasil 41/41 dibatasi pada run yang dilaporkan dan celah dicatat dalam backlog.
- [ ] Fase 2 diizinkan: desain responsif dan aksesibilitas sesuai kontrak.
- [x] Fase 3 diimplementasikan: enam fitur, rute `/api/analysis`, tes, dan dokumentasi.
- [x] Fase 4 diimplementasikan: otomasi, antrean job, publish WordPress, multi-site, scheduler, token/biaya, ekspor, workflow, tes, dan dokumentasi.

## Phase 4 — Automation & Publishing

Status: **terimplementasi dan terverifikasi lewat tes otomatis** (bukan integrasi live). Verifikasi 19 Desember 2026 pada Node.js v24.22.2: `npm test` = **100 tes, 100 lulus, 0 gagal** (27 tes baru di `test/phase4.test.js`; 73 tes lama tetap lulus). `node --check server.js` dan seluruh `lib/*.js` lolos. `data/` tidak ada di workspace dan diabaikan `.gitignore`. Tidak ada integrasi WordPress, router, atau pencarian nyata yang diuji.

Batasan yang dipegang:

- Tetap memakai Node.js 18+ tanpa dependensi baru. Gunakan built-in `node:http`, `node:https`, `node:fs`, `node:path`, `node:crypto`, `node:test`, `fetch`, `AbortController`, `Intl`, dan `node:events`. Tidak ada framework, bundler, atau build step.
- API dan perilaku Phase 1–3 yang sudah ada dipertahankan. Rute lama tetap di [`route()`](server.js:1464); penambahan dilakukan lewat dispatch baru, bukan rewrite.
- Semua data persisten berada di bawah direktori `data/` yang ditambahkan ke `.gitignore` (dan `DATA_DIR` dapat dioverride untuk tes). Tidak ada data yang ditulis ke file sumber yang terlacak.
- Tidak ada publish otomatis tanpa persetujuan eksplisit. Default `AUTO_PUBLISH_ENABLED=false` dan approval manusia tetap menjadi gerbang sebelum publish.
- Kredensial WordPress hanya ada di server, terenkripsi, tidak pernah dikirim ke browser/log/error/ekspor.

### Status implementasi terverifikasi (4.0–4.10)

| Area | Status | Bukti kode/tes |
|---|---|---|
| `lib/store.js` | Selesai | `JsonStore`, `atomicWriteJson()`, `fsyncDir()`, karantina file rusak, antrean tulis `enqueue()`, mode `0o600`/`0o700`. Dipakai seluruh modul Phase 4. |
| `lib/redact.js` | Selesai | `redactSecret()`, `redactSite()` (hapus `appPassword`, tambah `hasCredential`), `safeError()`, redaksi `Basic`/`Bearer`/kredensial URL. |
| `lib/sites.js` | Selesai | `SiteStore` CRUD, AES-256-GCM `encryptPassword()`/`decryptPassword()` (scrypt), validasi URL HTTPS default, `getWithPassword()`, `testConnection()`. |
| `lib/wordpress.js` | Selesai | `testWordPressConnection()`, `createWordPressPost()`, `updateWordPressPost()`, `publishArticle()`, `resolveTerms()`, `uploadFeaturedImage()` multipart manual, `reconcilePostBySlug()`, redirect manual 3 hop, timeout 15 detik, batas respons 2 MB. |
| `lib/markdown.js` | Selesai | `markdownToHtml()` meng-escape HTML mentah, `safeHref()`, `slugify()`, `escapeHtml()`. |
| `lib/jobs.js` | Selesai | `JobQueue`: batch, status, retry (`maxAttempts` default 3), cancel via AbortController, semaphore `JOB_CONCURRENCY`, pemulihan restart, `publishJob()` dengan lock `publishAttempt`. |
| `lib/tokens.js` | Selesai | `TokenLedger`, `extractUsage()`, `costFor()`, `summarizeUsage()` dengan `usageAvailable`/`priced`; token null bila tidak dilaporkan. |
| `lib/export.js` | Selesai | `exportArticle()`, `exportBatch()` format `md`/`html`/`json`, metadata SEO + WordPress dipertahankan, batas 100 artikel. |
| `lib/scheduler.js` | Selesai | `Scheduler`, `zonedLocalToUtc()`, `nextDue()`, tick 20 detik `.unref()`, reschedule/cancel/approve/publish-now, lock `publishing`, default `Asia/Jakarta`, penolakan DST gap, flag ambigu. |
| `lib/automation.js` | Selesai | `runWorkflow()` tahap `research→outline→generate→seo→review`, artifact per job, error tersanitasi, resume tahap selesai; publish tidak dipanggil di workflow. |
| `server.js` | Selesai | `phase4()` dispatcher, `Phase4Runtime`, `generateArticleCore()`/`requestEditorialCore()` (refaktor tanpa mengubah SSE lama), `isPhase4Route()`, dispatch sebelum filter lama di `route()`. |
| `public/index.html` | Selesai | Section `#automation`, `#publishing`, `#usage`; nav rail + drawer; handler `p4*`; polling visibility-aware; tanpa `localStorage`/`innerHTML` di kode Phase 4. |
| `test/phase4.test.js` | Selesai | 27 tes unit/integrasi dengan transport tiruan. |
| `README.md`, `.env.example`, `.gitignore` | Selesai | Variabel Phase 4 terdokumentasi; `/data/` diabaikan. |

### Deviasi dari rencana awal

- `JOB_CONCURRENCY` default **2** (rencana awal menulis 1), clamp 1–5; `MAX_BATCH_ITEMS` default **50**, clamp 1–100.
- `publishArticle(site, article, options, deps)` memakai argumen keempat `deps` (transport/fetch) agar dapat diuji; pemanggil `JobQueue.publishJob()`/`Scheduler` meneruskan deps.
- `module.exports` di `server.js` selalu diisi (termasuk saat dijalankan lewat `npm start`) karena `lib/export.js` melakukan `require('../server')` lazy untuk `splitArticle()`/`formatArticle()`.
- Rute tambahan di luar rencana awal ikut diimplementasikan: `POST /api/jobs/:id/publish`, `GET/POST /api/workflows`, `GET /api/workflows/:id`, `POST /api/workflows/:id/{advance,resume,cancel,approve}`, `GET /api/automation/status`, `POST /api/automation/tick`, serta alias `PATCH/POST` untuk `/api/pricing`.
- Workflow tidak pernah memanggil publish; `approve` tanpa `publish: true` hanya menandai approval. Auto-publish scheduler mensyaratkan job sudah `completed` (`schedule.autoPublish === true` dan `AUTO_PUBLISH_ENABLED=true`), bukan sekadar approval.
- `WORKFLOW_AUTO_APPROVE=true` hanya menyelesaikan tahap `review` otomatis; job tetap `awaiting-approval`.
- Penulisan atomik: chmod `0o600`/`0o700` dan fsync direktori adalah best-effort/no-op di Windows.
- `runWorkflow()` mengembalikan `awaitingApproval: true` dan `usageId: ''`; usage automation dicatat saat tahap `generate` selesai.
- `sourceBlocklist`/`P4_LIMITS` membatasi sumber Phase 4 ke 8, konsisten dengan Phase 3.

### Hasil tes terverifikasi

- `npm test` (Node.js v24.22.2): **100 tests, 100 pass, 0 fail** — 73 tes Phase 1–3 + 27 tes `test/phase4.test.js`.
- Cakupan 27 tes Phase 4: multi-site (4), WordPress (4), job queue (6), scheduler (5), token/biaya (2), ekspor (2), workflow (3), auth (1), UI statis (1). Seluruhnya memakai transport router/WordPress/pencarian/ekstraksi tiruan; tidak ada panggilan jaringan nyata.
- `node --check server.js` dan `node --check` untuk 10 file `lib/*.js`: lolos.
- Scan `TODO/FIXME/placeholder/stub/not implemented/fake` di `server.js` dan `lib/*.js`: tidak ada temuan.
- Audit credential logging: `lib/wordpress.js` hanya menaruh Basic auth di header (tidak dilog), error memakai kode aman; `lib/sites.js` tidak merender plaintext; `console.error` di `lib/jobs.js:354,374`, `lib/scheduler.js:150`, `lib/store.js:93,95,116` memakai `safeError()`/nama file saja. Tes marker sintetis memastikan rahasia tidak muncul di respons, error, job, atau log.
- `data/` tidak ada di workspace; `.gitignore` memuat `/data/`.

### Batasan dan item terbuka Phase 4

- Tidak ada uji live terhadap WordPress, router, atau penyedia pencarian; hanya transport tiruan.
- Persistensi JSON hanya untuk satu proses; tidak ada lock lintas proses/instance.
- Mode file dan fsync direktori tidak efektif di sebagian platform (Windows).
- UI belum punya tombol unduh per baris job; ekspor job lewat centang lalu **Ekspor job tercentang**. Upload featured image belum punya jalur UI, hanya fungsi server/tes.
- Timer scheduler hanya mulai saat `node server.js`; impor untuk tes tidak menyalakan timer.
- Verifikasi browser interaktif (enam lebar, keyboard, kontras) untuk section Phase 4 belum dijalankan; bukti UI saat ini adalah tes statis.
- `phase4` masih memakai `getPhase4Runtime()` global per proses; reset hanya untuk tes. Operasi paralel lintas instance tetap di luar cakupan.

### 4.0 File dan simbol yang akan ditambah atau disentuh

| File | Peran |
|---|---|
| `lib/store.js` | `JsonStore` durable, `atomicWriteJson()`, antrean tulis per file, karantina file rusak, `DataDir` helper. |
| `lib/redact.js` | `redactSecret()`, `redactSite()`, `safeError()`, daftar secret terkonfigurasi. |
| `lib/sites.js` | `SiteStore`: CRUD multi-site, validasi URL, enkripsi kata sandi aplikasi WordPress, default per situs. |
| `lib/wordpress.js` | `wordpressRequest()`, `testWordPressConnection()`, `createWordPressPost()`, `updateWordPressPost()`, `resolveTerms()`, `uploadFeaturedImage()`, `reconcilePostBySlug()`. Transport diinjeksi lewat `deps.fetch` untuk tes. |
| `lib/markdown.js` | `markdownToHtml()` server-side yang aman (escaped, tanpa HTML mentah), turunan dari `splitArticle()`/`sanitizeOutput()`. |
| `lib/jobs.js` | `JobQueue`, transisi status, retry, cancel, concurrency semaphore, pemulihan restart, `runJob()`. |
| `lib/tokens.js` | `TokenLedger`, `recordUsage()`, `costFor()`, `summarizeUsage()`. |
| `lib/export.js` | `exportArticle()`, `exportBatch()` untuk Markdown, HTML, dan JSON dengan metadata SEO dipertahankan. |
| `lib/scheduler.js` | `Scheduler`, `zonedLocalToUtc()`, `nextDue()`, tick, reschedule, cancel, penguncian publish. |
| `lib/automation.js` | `runWorkflow()`, status per tahap, approval gate, resume dari tahap gagal. |
| `server.js` | Tambah `phase4()` dispatcher dan rute baru di [`route()`](server.js:1464); refaktor kecil `generate()`/`editorial()` menjadi fungsi inti agar dapat dipakai worker tanpa mengubah SSE lama; ekspor simbol baru di [`module.exports`](server.js:1538). |
| `public/index.html` | Nav baru, section UI, form situs, antrean job, scheduler, approval, dashboard token/biaya, ekspor, panel workflow; memakai token CSS yang sudah ada. |
| `test/phase4.test.js` | Tes unit/integrasi Phase 4 dengan transport router, pencarian, ekstraksi, dan WordPress tiruan; tanpa jaringan nyata. |
| `README.md`, `.env.example`, `.gitignore` | Dokumentasi perilaku terverifikasi, placeholder env, dan `data/` diabaikan. |

Prinsip refaktor `server.js`: [`generate()`](server.js:492) tetap menjadi pembungkus SSE dan tetap lulus tes lama. Logika non-streaming dipindah ke `collectArticle()` yang sudah ada ([`collectArticle()`](server.js:586)) dan helper baru `generateArticleCore(body, deps)` yang mengembalikan `{ article, warning, violations, usage }`. [`editorial()`](server.js:641) memanggil `requestEditorialCore(body, deps)`; pembungkus HTTP lama dipertahankan. Dengan begitu worker Phase 4 memakai [`buildMessages()`](server.js:411), [`loadSkills()`](server.js:370), [`selectSkills()`](server.js:381), [`sanitizeOutput()`](server.js:287), [`detectViolations()`](server.js:386), [`normalizeItalics()`](server.js:326), [`splitArticle()`](server.js:301), [`formatArticle()`](server.js:317), dan [`countBodyWords()`](server.js:321) yang sama.

Analisis Phase 3 yang dipakai ulang oleh workflow: [`searchNews()`](server.js:135), [`extractOne()`](server.js:257), [`manageSources()`](server.js:949), [`analyzeKeywords()`](server.js:787), [`analyzeSerpData()`](server.js:869), [`analyzeFacts()`](server.js:1068), [`analyzeSeo()`](server.js:1189), dan [`analyzeLinks()`](server.js:1365). Publish tidak mengubah fungsi-fungsi tersebut.

### 4.1 Penyimpanan durable dan format file

Struktur direktori data (semua diabaikan Git):

```text
data/
  sites.json          # versi, daftar situs; kata sandi terenkripsi
  jobs.json           # versi, daftar job; tidak menyimpan isi artikel lengkap
  schedules.json      # versi, daftar jadwal
  pricing.json        # tarif provider/model
  usage/YYYY-MM.json  # ledger token per bulan
  articles/<jobId>.json  # artefak workflow dan draf per job
```

Setiap file JSON memakai bentuk `{ "version": 1, "updatedAt": "<ISO>", ... }`. `JsonStore` menyediakan:

- `load(file, fallback)`: baca sekali saat start; JSON rusak dipindah ke `<file>.corrupt-<timestamp>` lalu mulai dari fallback dengan log aman (tanpa isi file).
- `save(file, value)`: serialisasi per file dengan promise chain agar dua request tidak menulis bersamaan. Tulis ke `<file>.<pid>.<counter>.tmp` di direktori yang sama, `fsync` file, tutup, lalu `fs.rename()` atomik ke nama akhir. `fsync` direktori dilakukan bila platform memungkinkan. Tulis ulang state job dan transisi schedule dilakukan sebelum efek samping jaringan.
- Mode file `0o600` untuk `sites.json` dan file yang memuat rahasia; direktori `0o700` bila didukung.
- Batas ukuran body API tetap memakai [`readBody()`](server.js:475) dengan batas 1 MB. Penulisan file besar (draf) dilakukan sebagai file terpisah per job.

Pembatasan yang diakui: penyimpanan ini mengasumsikan satu proses Node. Multi-proses/multi-instance tidak didukung tanpa lock eksternal; dokumentasikan di README.

### 4.2 Multi-site management

Bentuk situs yang disimpan di `data/sites.json`:

```json
{
  "id": "site_<random>",
  "name": "Contoh",
  "url": "https://contoh.id",
  "username": "editor",
  "appPassword": { "iv": "...", "tag": "...", "data": "..." },
  "wordpress": {
    "defaultStatus": "draft",
    "defaultCategoryIds": [],
    "defaultTags": [],
    "defaultAuthorId": null
  },
  "defaults": {
    "model": "", "lang": "id", "tone": "netral", "angle": "praktis",
    "words": 1200, "notes": "", "brandVoice": "", "outline": "",
    "skills": [], "articleFormat": "excerpt"
  },
  "hasCredential": true,
  "createdAt": "<ISO>",
  "updatedAt": "<ISO>"
}
```

- Kata sandi aplikasi WordPress dienkripsi AES-256-GCM memakai kunci dari env `SITE_SECRET_KEY` (diturunkan dengan `scrypt` + salt acak per situs) dan IV acak per enkripsi. Jika `SITE_SECRET_KEY` kosong, pembuatan/ubah situs yang membawa kata sandi ditolak `400` dengan pesan bahwa kunci belum diatur; tidak ada fallback menyimpan kata sandi plaintext. `.env.example` hanya berisi placeholder `SITE_SECRET_KEY=`.
- Respons API memakai `redactSite(site)`: `appPassword` dan field kripto dihapus, diganti `hasCredential: boolean`. Kata sandi tidak pernah muncul di daftar, GET detail, error, log, job, ekspor, maupun HTML.
- URL situs divalidasi dengan [`webUrl()`](server.js:52): hanya `http:`/`https:`, tanpa kredensial di URL. Default menolak `http:`; `ALLOW_INSECURE_WP=true` diperlukan untuk WordPress lokal tanpa TLS. Semua redirect dicek ulang; permintaan WordPress memakai timeout 15 detik dan batas ukuran respons.
- `username` boleh dikembalikan ke UI (bukan rahasia); kata sandi hanya dikirim sekali dari input `type=password` ke server, dikosongkan setelah simpan, dan tidak pernah masuk `localStorage`. Indikator hanya `hasCredential`.

Endpoint (semua melewati auth [`authorize()`](server.js:626) kecuali `/api/config`):

| Method + path | Payload | Hasil |
|---|---|---|
| `GET /api/sites` | — | Daftar situs teredaksi. |
| `POST /api/sites` | `name`, `url`, `username`, `appPassword`, `wordpress`, `defaults` | Situs dibuat; rahasia tidak dikembalikan. |
| `GET /api/sites/:id` | — | Detail teredaksi. |
| `PUT /api/sites/:id` | Field yang diubah; `appPassword` opsional (kosong = pertahankan, `null` = hapus) | Situs diperbarui. |
| `DELETE /api/sites/:id` | — | `409` bila ada job pending/running atau jadwal aktif untuk situs; selain itu dihapus. |
| `POST /api/sites/:id/test` | — | Uji koneksi dan izin WordPress; hasil tanpa rahasia. |

Default per situs dipakai oleh bulk generator dan workflow bila payload tidak menyediakan field. UI Brief tetap memakai preset browser yang ada ([`savePreset`](public/index.html:913), [`loadPreset`](public/index.html:922)); saat membuat job, UI mengirim snapshot Brief dan/atau `siteId` sehingga preset lokal dan default server tidak saling menimpa.

### 4.3 WordPress integration

- Base REST dibentuk dari `site.url` + `/wp-json/wp/v2`; tidak mengikuti environment lain. Autentikasi memakai header `Authorization: Basic base64(username:appPassword)`; header tidak pernah dilog atau dimasukkan ke `safeError()`.
- `testWordPressConnection(site, deps)`: `GET /users/me?context=edit` (atau `/users/me`) dengan timeout; sukses 200 menghasilkan `{ ok, user: { id, name }, capabilities? }`; gagal dipetakan ke kode aman (`auth-failed`, `not-found`, `network`, `invalid-response`) tanpa body mentah yang bisa memuat rahasia.
- `createWordPressPost(site, payload, deps)`: `POST /posts` dengan `title`, `content` HTML dari `markdownToHtml()`, `excerpt`, `slug`, `status` (`draft` atau `publish`), `categories`, `tags`, `featured_media`, `author` bila diisi. `updateWordPressPost()` memakai `POST /posts/:id` bila `wordpressPostId` sudah ada.
- Kategori dan tag: `resolveTerms(site, kind, namesOrIds, deps)` membaca `GET /categories` atau `GET /tags` (pagination), memakai ID yang ada, dan hanya membuat istilah baru bila user secara eksplisit mengizinkan (`createMissingTerms: true`). Nama dinormalisasi dan dibatasi panjangnya.
- Featured image: `uploadFeaturedImage(site, { filename, contentType, buffer, altText }, deps)` mengirim multipart ke `POST /media` dengan `Content-Disposition` aman, lalu mengembalikan media ID. Multipart dibangun manual dengan `Buffer` agar tidak bergantung pada dukungan `FormData`/`Blob` Node 18 yang tidak konsisten.
- Hasil publish disimpan pada job/schedule: `wordpress: { siteId, postId, url, status, publishedAt, slug }`. URL hasil divalidasi dengan [`webUrl()`](server.js:52) sebelum ditampilkan; UI merender sebagai tautan `rel="noopener noreferrer"`.
- Idempotensi: sebelum create, worker mengambil lock publish di job dan menyimpan `publishAttempt` (`siteId`, `slug`, `idempotencyKey`, `startedAt`). Jika `wordpressPostId` sudah ada, lakukan update, bukan create. Jika proses mati di tengah create, state dipulihkan sebagai `needs-reconcile` dan tidak otomatis membuat post kedua; `reconcilePostBySlug()` dapat memeriksa `GET /posts?slug=...&status=any` atas perintah eksplisit.
- Slug digest menghasilkan slug URL-safe dari judul Markdown; konflik slug ditangani WordPress dan dikembalikan sebagai error yang bisa di-retry atau diganti judul/slug.

### 4.4 Job queue dan bulk generator

Job adalah unit kerja per artikel; batch adalah kumpulan job yang berbagi `batchId`.

```json
{
  "id": "job_<random>",
  "batchId": "batch_<random>",
  "type": "generate | workflow",
  "status": "pending | running | completed | failed | cancelled",
  "keyword": "cloud backup untuk UMKM",
  "siteId": "site_...",
  "brief": { "model": "...", "lang": "id", "tone": "netral", "angle": "praktis", "words": 1200, "notes": "", "brandVoice": "", "outline": "", "skills": [], "articleFormat": "excerpt" },
  "stage": "research | outline | generate | seo | review | publish | done",
  "stages": [{ "name": "research", "status": "pending|running|completed|failed|skipped|awaiting-approval", "startedAt": "", "finishedAt": "", "error": "", "summary": {} }],
  "progress": { "percent": 0, "message": "" },
  "attempts": 0,
  "maxAttempts": 3,
  "cancelRequested": false,
  "error": "",
  "usageId": "",
  "exportId": "job_...",
  "wordpress": null,
  "createdAt": "", "updatedAt": "", "startedAt": "", "finishedAt": ""
}
```

- Status dan transisi: `pending → running → completed | failed | cancelled`; `failed → pending` lewat retry; `running → cancelled` lewat `cancelRequested` dan `AbortController`. `completed`/`cancelled` tidak kembali otomatis. Retry menaikkan `attempts` hingga `maxAttempts` (default 3) dengan backoff eksponensial singkat; error disimpan dengan `safeError()`.
- Concurrency: semaphore internal dari env `JOB_CONCURRENCY` (default 1, clamp 1–5). Tick worker memakai `setImmediate`/microtask dan tidak memblokir HTTP. Batch maksimum default 50 item (`MAX_BATCH_ITEMS`, clamp 1–100); item kosong dilewati dan dilaporkan.
- Durable: setiap perubahan status/stage ditulis ke `data/jobs.json` secara atomik sebelum langkah berikutnya. Saat start, `running` tanpa `publish` yang belum selesai dikembalikan ke `pending` bila belum melewati batas retry; state `publishing`/`needs-reconcile` tidak dijalankan ulang otomatis. Artefak besar (outline, sumber, draf, hasil SEO/fakta) disimpan di `data/articles/<jobId>.json`; `jobs.json` hanya menyimpan referensi dan ringkasan.
- Cancel: `POST /api/jobs/:id/cancel` menandai `cancelRequested`, memicu `AbortController` job, dan menunggu transisi aman; job yang sudah `completed` atau sudah publish mengembalikan `409`.
- Bulk generator memakai Brief yang sama untuk semua item; setiap item boleh membawa override kecil (`keyword`, `topic`, `notes`, `focusKeyword`). Per-item progress (`stage`, `percent`, `message`) diekspos lewat GET job; UI melakukan polling ringan, bukan SSE baru.
- Rute:

| Method + path | Payload | Hasil |
|---|---|---|
| `POST /api/jobs` | `{ items: [{ keyword, overrides? }], brief, siteId?, type?, batchSize? }` atau satu `keyword` | Membuat batch/job; mengembalikan `{ batchId, jobs: [...] }` tanpa menjalankan sinkron di request. |
| `GET /api/jobs` | Query `status`, `batchId`, `siteId`, `limit`, `offset` | Daftar ringkas job; maksimum default 100. |
| `GET /api/jobs/:id` | — | Job lengkap termasuk `stages`, `progress`, `wordpress` (tanpa rahasia). |
| `POST /api/jobs/:id/cancel` | — | `202` bila dibatalkan/ditandai; `409` bila sudah selesai. |
| `POST /api/jobs/:id/retry` | — | `202` bila status gagal/cancelled dan masih di bawah batas; `409` bila tidak boleh. |
| `POST /api/jobs/:id/approve` | `{ siteId?, publish?: false, mode?: "draft"|"publish" }` | Gerbang approval workflow; tanpa `publish: true` hanya menyimpan sebagai draf yang disetujui untuk publish berikutnya. |
| `POST /api/jobs/batch/:batchId/cancel` | — | Membatalkan semua job aktif dalam batch. |

Generate di worker memakai `generateArticleCore()` dengan brief yang sama dengan [`write()`](public/index.html:662), termasuk `enforce: true`, `articleFormat`, dan skill; output dinormalisasi dengan `sanitizeOutput()`/`formatArticle()`, lalu diverifikasi ulang dengan `detectViolations()` sebelum disimpan sebagai hasil job.

### 4.5 Publishing scheduler

- Data jadwal di `data/schedules.json`:

```json
{
  "id": "sch_<random>",
  "jobId": "job_...",
  "siteId": "site_...",
  "localDateTime": "2026-12-20T09:00",
  "timeZone": "Asia/Jakarta",
  "scheduledFor": "2026-12-20T02:00:00.000Z",
  "status": "scheduled | awaiting-approval | publishing | published | cancelled | failed | needs-reconcile",
  "autoPublish": false,
  "wordpressPostId": null,
  "wordpressUrl": "",
  "createdAt": "", "updatedAt": "", "lastRunAt": "", "attempts": 0, "error": ""
}
```

- Zona waktu default `Asia/Jakarta`; validasi memakai `Intl.DateTimeFormat` dengan `timeZone` (fallback bila `Intl.supportedValuesOf` tidak tersedia) dan menolak zona tidak dikenal. Konversi lokal ke UTC memakai `zonedLocalToUtc(localDateTime, timeZone)`; waktu lokal yang tidak ada karena DST ditolak `400` dengan pesan jelas, waktu ambigu (fall-back) memilih offset lebih awal dan ditandai `ambiguous: true` di respons agar pengguna dapat memeriksa ulang. `scheduledFor` selalu disimpan UTC ISO; tampilan UI mengonversi kembali memakai `Intl` dengan zona yang sama.
- Tick scheduler berjalan tiap 15–30 detik dengan `setInterval(...).unref()` dan juga dipicu setelah create/update; hanya entry `status === "scheduled"` dengan `scheduledFor <= now` yang diproses. In-memory `Set` mencegah dua tick memproses entry sama; status diubah ke `publishing` dan ditulis atomik sebelum panggilan jaringan.
- Auto-publish gate: job/schedule hanya benar-benar mengirim ke WordPress bila `AUTO_PUBLISH_ENABLED=true` di env server **dan** schedule dibuat dengan `autoPublish: true` **dan** job sudah melewati approval (default workflow berhenti di `review`). Tanpa itu, entry due berubah ke `awaiting-approval`; UI menampilkan tombol eksplisit **Setujui & terbitkan** / **Terbitkan sebagai draf**.
- Duplikasi publish dicegah berlapis: (1) status `publishing` ditulis sebelum POST; (2) job menyimpan `wordpressPostId` dan lock `publishAttempt`; (3) restart mengubah `publishing` yang belum jelas menjadi `needs-reconcile`, tidak menjalankan ulang otomatis; (4) reschedule ditolak `409` bila entry sudah `published`/`publishing`; (5) cancel hanya berlaku untuk `scheduled`/`awaiting-approval` dan ditolak bila sudah mulai publish. Publish manual juga memeriksa `wordpressPostId` yang sama.
- Rute:

| Method + path | Payload | Hasil |
|---|---|---|
| `POST /api/schedules` | `{ jobId, siteId, localDateTime, timeZone?, autoPublish? }` | Membuat jadwal; `400` untuk waktu/zona tidak valid, `409` untuk job yang sudah dipublikasikan. |
| `GET /api/schedules` | Query `status`, `siteId` | Daftar jadwal dengan `scheduledFor` UTC dan `timeZone`. |
| `PATCH /api/schedules/:id` | `{ localDateTime?, timeZone? }` | Reschedule hanya untuk status `scheduled`/`awaiting-approval`. |
| `POST /api/schedules/:id/cancel` | — | Membatalkan jadwal yang belum dipublish. |
| `POST /api/schedules/:id/publish-now` | `{ mode: "draft"|"publish" }` | Jalur approval manual eksplisit; tetap memakai lock dan idempotensi publish. |

### 4.6 Token dan biaya

- Ledger disimpan di `data/usage/YYYY-MM.json`, ditulis atomik; setiap panggilan router mencatat satu entri:
  `{ id, at, provider, model, action, jobId?, batchId?, siteId?, inputTokens, outputTokens, totalTokens, usageAvailable, cost, currency, priced }`.
- `provider` diambil dari prefix model (`vendor/model`) bila ada, selain itu `"router"`; `model` disimpan apa adanya. `action` mencakup `generate`, `extend`, `rewrite`, `editorial:outline`, `editorial:titles`, `editorial:revise`, dan `automation`.
- **Tidak mengarang token**: hanya field `usage.prompt_tokens`, `usage.completion_tokens`, dan `usage.total_tokens` numerik yang dibaca dari respons router (SSE chunks atau JSON non-stream). Untuk stream, pengumpulan dilakukan di callback `collectArticle()` yang sudah memanggil `onMessage`; jika provider tidak mengirim blok `usage`, entri disimpan dengan `usageAvailable: false` dan `inputTokens = outputTokens = totalTokens = null`, bukan `0`. UI menampilkan "Tidak tersedia" dan ringkasan menampilkan cakupan (`usageAvailable` vs total panggilan), bukan rata-rata palsu.
- Pricing di `data/pricing.json`: `{ version, currency, entries: [{ provider, model, inputPer1M, outputPer1M }] }`. `costFor(usage, pricing)` mengembalikan `null` bila usage tidak tersedia atau tarif tidak ditemukan; biaya dihitung per 1 juta token dan disimpan dengan pembulatan 6 desimal. `priced: false` ditampilkan jelas di UI. Tarif tidak diambil dari internet dan tidak ada hardcode harga provider.
- Ringkasan per artikel (`jobId`) dan per periode (`from`, `to`, `groupBy=day|provider|model|site`, `timeZone` opsional default `Asia/Jakarta`) memakai agregasi memori dari file bulanan yang relevan; tidak ada angka karangan bila file belum ada atau token null.
- Rute: `GET /api/usage?jobId=&from=&to=&groupBy=` untuk ringkasan; `GET /api/pricing` dan `PUT /api/pricing` untuk konfigurasi tarif (validasi angka non-negatif, provider/model string, ditulis atomik). Hanya operator terautentikasi yang dapat mengubah pricing.

### 4.7 Export

- `lib/export.js` membangun ekspor dari artikel yang tersimpan pada job atau dari `articles` yang dikirim (untuk draf editor saat ini). Metadata SEO diambil dari `splitArticle()`: `title`, `excerpt`, `body`, ditambah `focusKeyword`, `slug`, `wordCount`, `siteId`, `wordpress.postId`, `wordpress.url` bila ada. Metadata ini tidak dibuang.
- Format:
  - Markdown: isi kanonik `formatArticle(splitArticle(markdown))`; untuk batch, file `.md` berisi beberapa artikel yang dipisah `\n\n---\n\n` dengan komentar metadata HTML di awal atau front matter YAML sederhana (title, slug, excerpt, focusKeyword, sourceUrl).
  - HTML: dokumen mandiri dengan `<html lang>`, `<title>`, `<meta name="description">`, `<meta name="keywords">` bila ada, `<link rel="canonical">` hanya bila URL WordPress valid, dan isi dari `markdownToHtml()` yang meng-escape HTML mentah serta atribut; tidak ada script yang disisipkan.
  - JSON: array/objek `{ version, exportedAt, articles: [{ id, title, excerpt, slug, markdown, html, wordCount, seo: { focusKeyword, metaDescription }, wordpress: { postId, url } | null }] }`.
- Rute `POST /api/export`: body `{ format: "md"|"html"|"json", jobIds?: [], articles?: [{ title?, markdown, focusKeyword?, slug? }], filename? }`; `Content-Disposition: attachment; filename="<slug>.<ext>"` untuk single, dan satu file gabungan untuk batch. Tidak membuat ZIP (tanpa dependensi); batch Markdown/HTML digabung dengan delimiter eksplisit, JSON memuat array. Validasi: maksimum 100 artikel per ekspor, ukuran total dibatasi, `format` tidak dikenal ditolak `400`.
- UI: tombol unduh `.md` yang sudah ada ([`btnDl`](public/index.html:318), handler di [825](public/index.html:825)) tetap dipertahankan; tambah pilihan `.html` dan `.json` serta ekspor batch dari daftar job.

### 4.8 Automation workflow

- `runWorkflow(job, deps)` menjalankan tahap berurutan: `research → outline → generate → seo → review → publish`. Status setiap tahap dicatat di `job.stages` dan dipersist setelah tiap transisi; error per tahap disimpan sebagai `safeError()` dan tahap sebelumnya tidak diulang saat retry (`resume: true` membaca artefak di `data/articles/<jobId>.json`).
- Tahap memakai ulang fitur Phase 1–3, bukan implementasi kedua:
  - `research`: `searchNews()` lalu ekstraksi `extractOne()`/`manageSources()` untuk sumber terpilih (maksimum 8), ringkasan SERP via `analyzeSerpData()`.
  - `outline`: memanggil `requestEditorialCore({ action: "outline", ... })` dengan topik, bahasa, suara merek, dan catatan dari brief.
  - `generate`: `generateArticleCore()` dengan outline dan brief yang sama, termasuk skill dan enforcement yang sudah ada.
  - `seo`: `analyzeSeo()` ditambah `analyzeKeywords()` dan `analyzeFacts()` (sumber terpilih) untuk ringkasan review; `analyzeLinks()` opsional bila kandidat tautan diberikan.
  - `review`: job berhenti di status `awaiting-approval` secara default. Ringkasan menampilkan kelulusan/peringatan SEO, klaim tanpa bukti, keluhan skill, dan peringatan sanitasi. Tidak ada panggilan WordPress pada tahap ini.
  - `publish`: hanya berjalan lewat `POST /api/jobs/:id/approve` (manual) atau scheduler dengan gerbang auto-publish yang dijelaskan di 4.5. Memakai `createWordPressPost()`/`updateWordPressPost()` dan menyimpan hasil ke `job.wordpress`.
- `autoApprove` default `false`; konfigurasi env `WORKFLOW_AUTO_APPROVE=true` hanya mengizinkan tahap `review` selesai otomatis untuk menghasilkan draf, tetap membutuhkan target publish eksplisit dan `AUTO_PUBLISH_ENABLED` untuk publish langsung. Bila tidak ada `siteId`, workflow berhenti di review dan dapat diekspor tanpa publish.
- Keyword sebagai input utama: `keyword` dipakai sebagai `topic` dan kueri research; `focusKeyword` workflow diset dari keyword kecuali di-override. Semua input dibatasi ukurannya dan output dicatat sebagai data tak tepercaya.

### 4.9 Integrasi UI ke Editorial Studio

- Desain tetap memakai token dan pola yang ada di [`public/index.html`](public/index.html:8): variabel `--bg`, `--panel`, `--ink`, `--muted`, `--line`, `--accent`, panel `.p3`, `.badge`, `.row`, `.hidden`, target sentuh 44px, `:focus-visible`, dan dukungan mode gelap/reduced motion.
- Navigasi samping dan drawer ([markup](public/index.html:147)) mendapat entri baru yang konsisten: `01 · Brief`, `02 · Riset`, `03 · Draf`, `04 · Otomasi`, `05 · Publikasi`, `06 · Biaya`. Kedua daftar tautan diperbarui bersamaan; penanganan klik yang sudah ada ([343](public/index.html:343)) tetap bekerja.
- Section baru di dalam `.layout`:
  - `#automation`: textarea kata kunci (satu per baris), pilihan situs dan preset/brief, tombol **Buat antrean**, daftar batch/job dengan progress, status tahap, tombol retry/cancel/approve, dan state kosong/memuat/gagal.
  - `#publishing`: CRUD situs (form nama, URL, username, kata sandi `type=password`, default situs), tombol **Uji koneksi**, form jadwal dengan input tanggal/waktu lokal dan zona (default `Asia/Jakarta`), daftar jadwal dengan reschedule/cancel/publish-now, dan state tanpa situs/tanpa jadwal.
  - `#usage`: ringkasan token dan biaya per artikel serta per periode (harian/bulanan, provider/model), tabel dengan label "Tidak tersedia" untuk token/biaya yang tidak dilaporkan atau belum punya tarif.
  - Ekspor `.md`, `.html`, `.json` untuk draf/current editor dan untuk artikel job terpilih; tombol lama tetap ada.
- Setiap tombol baru harus terhubung ke handler nyata dan diuji; tidak ada tombol dekoratif. Semua data dari server dirender dengan `textContent`/elemen programatik (pola [`p3El()`](public/index.html:1005)), bukan `innerHTML` untuk teks tak tepercaya. URL hasil publish diperiksa dengan [`p3SafeHref()`](public/index.html:1037). Form kata sandi situs tidak memakai `localStorage`; nilai dikosongkan setelah simpan/gagal.
- Polling job/schedule memakai `AbortController` dan berhenti saat section tidak aktif atau halaman ditutup; tombol operasi sinkron memakai [`guarded()`](public/index.html:763) agar perilaku Stop/busy tetap konsisten. Loading, empty, error, disabled, progress (`role="progressbar"`, `aria-valuenow`), dan sukses diumumkan via `role="status"`/`aria-live` tanpa merebut fokus.
- Responsif: section baru harus lulus 320, 375, 768, 1024, 1280, 1440 CSS px tanpa overflow horizontal halaman; tabel dapat dibungkus atau berubah menjadi kartu bertumpuk pada layar sempit; tombol membungkus; input dan label tetap terhubung. Verifikasi visual dan keyboard tetap menjadi gerbang terpisah.

### 4.10 Strategi pengujian

- File baru `test/phase4.test.js` memakai `node:test` dan `node:assert/strict`, gaya yang sama dengan [`test/phase3.test.js`](test/phase3.test.js:12) dan [`test/router.test.js`](test/router.test.js:29): respons palsu `EventEmitter` dengan `writeHead`/`end`, request `Readable.from([Buffer.from(JSON.stringify(...))])` untuk menguji `route()`, dan `runInNewContext` untuk mengambil potongan kode klien dari `public/index.html` seperti tes editorial/Phase 3.
- Fixture: `fs.mkdtemp(path.join(os.tmpdir(), 'artikel-ai-p4-'))` sebagai `DATA_DIR`; `deps.fetch` tiruan untuk router dan WordPress; `deps.searchNews`, `deps.extractOne` tiruan; `testWordPressConnection`/`createWordPressPost` memakai transport palsu yang merekam request dan mengembalikan `Response`/objek palsu. Tidak ada koneksi jaringan nyata, tidak ada panggilan ke WordPress/router/SearXNG asli.
- Cakupan minimal:
  1. `JsonStore`: tulis atomik, file `.tmp` tidak tertinggal, JSON rusak dikarantina, reload mempertahankan data.
  2. `JobQueue`: transisi status lengkap, batas concurrency, antrean batch, retry dengan `attempts`, cancel saat running memakai AbortSignal, pemulihan setelah restart, job `publishing` menjadi `needs-reconcile`.
  3. WordPress: header Basic auth benar, test connection, create draft/publish, update memakai post ID, kategori/tag/featured media/slug, hasil URL tersimpan; marker rahasia sintetis tidak muncul di respons, error, job, log yang ditangkap, atau ekspor.
  4. Multi-site: CRUD, redaksi `appPassword`, enkripsi at-rest tidak menyimpan plaintext, penolakan tanpa `SITE_SECRET_KEY`, default per situs dipakai job, DELETE ditolak saat ada job aktif.
  5. Scheduler: konversi `Asia/Jakarta`, zona lain, DST tidak valid/ambigu, reschedule/cancel, tick hanya memproses due, `autoPublish` default false dan gerbang env, dua tick bersamaan tidak publish dua kali, publish yang sudah ada tidak diulang, reschedule setelah publish `409`.
  6. Token/biaya: usage dikumpulkan dari stream dan non-stream, provider tanpa usage menghasilkan `null`/`usageAvailable: false` (bukan 0), biaya dihitung hanya dengan tarif, ringkasan periode/artikel, pricing invalid ditolak.
  7. Export: Markdown/HTML/JSON single dan batch mempertahankan title, excerpt, focusKeyword, slug, metadata WordPress; escaping HTML; batas jumlah artikel.
  8. Workflow: urutan tahap, kegagalan di tahap tertentu dan resume, approval default `awaiting-approval`, publish hanya setelah approve, error tersanitasi.
  9. Klien: render tabel status/progress kosong/error, modul polling berhenti, tombol publish/schedule hanya memanggil endpoint yang ada, tidak ada password di `localStorage` yang ditulis kode Phase 4.
- Regresi: seluruh 73 tes lama wajib tetap lulus tanpa diubah; `server.js` tetap mengekspor simbol lama. Perintah yang dijalankan di fase implementasi:
  - `npm test` (seluruh suite, mengharapkan 73 tes lama + tes Phase 4, 0 gagal)
  - `node --test test/phase4.test.js` (fokus cepat)
  - `node --check server.js`
  - `git diff --check`
  - smoke lokal `set "PORT=38419" && set "DATA_DIR=%TEMP%\\artikel-ai-smoke" && npm start` lalu GET `/` dan `/api/config`; tidak memanggil router atau WordPress nyata.
- Gate: tes lama dan baru lulus, tidak ada rahasia sintetis bocor, tidak ada jaringan saat tes, dan `git status` hanya memuat file yang direncanakan.

### 4.11 Urutan pekerjaan, dependensi, dan risiko

Urutan implementasi yang disarankan:

| Urutan | Pekerjaan | Dependensi |
|---|---|---|
| 1 | `lib/store.js`, `lib/redact.js`, `lib/sites.js` + tes penyimpanan/redaksi | Tidak ada. |
| 2 | `lib/tokens.js`, `lib/export.js`, `lib/markdown.js` + tes | 1 (store). |
| 3 | `lib/wordpress.js` + tes transport tiruan | 1, 2 (redact, markdown). |
| 4 | Refaktor inti `generateArticleCore()`/`requestEditorialCore()` tanpa mengubah SSE lama + tes regresi | Pastikan 73 tes lama lulus sebelum lanjut. |
| 5 | `lib/jobs.js` dan rute `/api/jobs` (bulk generator) + tes queue | 1, 2, 4. |
| 6 | `lib/scheduler.js` dan rute `/api/schedules` + tes waktu/duplikasi | 1, 3, 5. |
| 7 | `lib/automation.js` dan rute approve + tes workflow | 3, 5. |
| 8 | UI Otomasi, Publikasi, Biaya, Ekspor + tes klien VM | 5, 6, 7. |
| 9 | `README.md`, `.env.example`, `.gitignore`, status plan + regresi penuh | Semua di atas. |

Risiko utama dan mitigasi:

- **Persistensi**: JSON rusak atau tulis terputus dapat menghilangkan antrean. Mitigasi: tulis atomik `.tmp` + `fsync` + `rename`, antrean tulis per file, karantina file korup, backup/ekspor manual, dan dokumentasi bahwa hanya satu proses yang didukung.
- **Concurrency**: dua tick/dua request dapat menjalankan job sama. Mitigasi: semaphore proses, lock in-memory per job/schedule, status `running`/`publishing` ditulis sebelum efek samping, dan tes dua pemanggil bersamaan.
- **Keamanan kredensial**: kata sandi WordPress atau `SITE_SECRET_KEY` bocor lewat respons/log/error. Mitigasi: enkripsi AES-256-GCM, redaksi terpusat, pengujian marker sintetis, tidak ada kredensial di `localStorage`/URL/ekspor, error publik generik, dan tidak menambah temuan S1/S3 lama.
- **Timezone/DST**: konversi lokal ke UTC meleset atau jadwal dobel. Mitigasi: simpan UTC + lokal + zona, validasi dengan `Intl`, tolak waktu DST nonexistent, tandai ambigu, default `Asia/Jakarta`, dan tes zona dengan DST.
- **Publish ganda**: retry/restart setelah POST berhasil tetapi sebelum respons tersimpan. Mitigasi: lock `publishAttempt`, `wordpressPostId`, status `needs-reconcile`, reconcilasi by slug manual, dan larangan retry otomatis pada state publish.
- **SSRF WordPress**: URL situs dapat mengarah ke layanan internal. Mitigasi: hanya operator terautentikasi yang dapat membuat situs, validasi `webUrl()`, HTTPS default, `ALLOW_INSECURE_WP` eksplisit, timeout/batas respons, redirect divalidasi ulang, dan dokumentasi risiko private network.
- **Kompatibilitas Node 18**: `FormData`/`Blob`/`Intl.supportedValuesOf` dapat berbeda antar patch. Mitigasi: multipart manual, fallback `Intl`, tes di Node 18+ dan Node 24, serta tidak menambah dependensi.
- **Regresi refaktor SSE/editorial**: memecah `generate()`/`editorial()` bisa mengubah kontrak stream. Mitigasi: pertahankan pembungkus dan tes lama sebagai gerbang wajib, jangan ubah payload/header SSE.
- **Provider tanpa usage atau tanpa harga**: dashboard bisa menampilkan angka palsu. Mitigasi: `null` eksplisit, flag `usageAvailable`/`priced`, dan catatan UI bahwa biaya hanya perkiraan dari tarif yang dikonfigurasi.
- **Batas ukuran data**: `jobs.json`/artefak tumbuh tanpa batas. Mitigasi: artefak per job di file terpisah, batas batch, pagination, dan pembersihan artefak lama hanya lewat aksi eksplisit di fase berikutnya.
