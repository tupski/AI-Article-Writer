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
