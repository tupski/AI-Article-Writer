# Artikel AI

Artikel AI membuat draf Markdown lewat router yang kompatibel dengan API OpenAI. Pencarian berita bersifat opsional.

## Jalankan

Gunakan Node.js 18 atau lebih baru. Proyek ini tidak memerlukan instalasi dependensi npm.

1. Salin [.env.example](.env.example) ke berkas lokal .env. Isi URL router dan kunci jika router memerlukannya.
2. Jalankan `npm start` atau `node server.js`.
3. Buka http://127.0.0.1:3000.

## Pengaturan

Server membaca .env saat mulai. Variabel yang sudah ada di lingkungan proses lebih diutamakan. Jangan simpan kunci atau kata sandi asli di berkas contoh.

| Variabel | Fungsi |
| --- | --- |
| `HOST`, `PORT` | Alamat HTTP. Default: `127.0.0.1:3000`. |
| `ROUTER_BASE_URL` | URL dasar router, termasuk `/v1` jika diperlukan. Server memakai `/models` dan `/chat/completions` di bawah URL ini. |
| `ROUTER_API_KEY` | Kunci akses router jika diperlukan. |
| `DEFAULT_MODEL` | Model awal jika diatur. |
| `APP_PASSWORD` | Kata sandi aplikasi. Jika kosong, aplikasi tidak meminta kata sandi. |
| `MAX_TOKENS` | Kosong memakai hitungan berdasarkan target kata. `0` tidak mengirim `max_tokens`. Bilangan bulat positif menetapkan batas token router. |
| `SEARCH_PROVIDERS`, `SEARXNG_URL` | Urutan penyedia berita dan URL dasar SearXNG. |
| `DATA_DIR` | Direktori data Phase 4 (sites, jobs, schedules, pricing, usage, artikel). Default `./data`, diabaikan Git. |
| `SITE_SECRET_KEY` | Kunci enkripsi kata sandi aplikasi WordPress. Wajib sebelum menyimpan situs berkredensial; tanpa kunci, `POST /api/sites` ditolak 400. |
| `ALLOW_INSECURE_WP` | Default `false`: URL situs wajib HTTPS. `true` hanya untuk WordPress lokal tanpa TLS. |
| `AUTO_PUBLISH_ENABLED` | Default `false`: jadwal due berhenti di `awaiting-approval`. `true` mengizinkan auto-publish hanya bila jadwal juga dibuat dengan `autoPublish: true` dan job sudah `completed`. |
| `WORKFLOW_AUTO_APPROVE` | Default `false`: tahap review workflow selesai, job tetap berhenti di `awaiting-approval`. `true` menandai review selesai otomatis; publish tetap butuh target eksplisit. |
| `JOB_CONCURRENCY` | Batas worker job paralel, clamp 1–5, default 2. |
| `MAX_BATCH_ITEMS` | Batas item per batch, clamp 1–100, default 50. |

## Tulis artikel

AI Editorial Studio membagi pekerjaan menjadi Brief, Riset, dan Draf. Gunakan navigasi samping atau tombol Navigasi pada layar kecil. Atur model, bahasa, gaya, dan panjang di Brief. Di Riset, pilih hingga delapan sumber dan buka cuplikan yang tersedia. Di Draf, tulis, perpanjang, edit, atau pratinjau Markdown sebelum menyalin atau mengunduhnya. Bilah atas menampilkan topik, model, status simpan lokal, dan kemajuan operasi. Stop membatalkan permintaan browser sejak tahap pencarian atau ekstraksi hingga streaming.

Isi topik dan pilih model. Atur bahasa, gaya, sudut pandang, dan panjang sesuai kebutuhan. Untuk memakai berita sebagai sumber, klik **Cari berita** dan pilih hasil sebelum klik **Tulis artikel**. Draf muncul selama proses penulisan. Kamu bisa mengedit, melihat pratinjau, memperpanjang, menyalin, atau mengunduhnya sebagai Markdown.

### Alur editorial

Di Brief, masukkan domain di **Website**, atur preferensi dan **Suara merek**, lalu klik **Simpan preset**. Untuk memakai pengaturan yang sama lagi, pilih domain dan klik **Muat preset**. **Buat kerangka AI** mengisi kerangka yang bisa diedit sebelum menulis artikel. Generator memakai kerangka dan suara merek dari Brief.

Di Draf, klik **Cari alternatif judul**, pilih judul, lalu klik **Pakai judul**. Untuk merevisi satu paragraf, letakkan kursor di paragraf dalam editor Markdown, isi instruksi jika perlu, lalu klik **Revisi paragraf di posisi kursor**. Gunakan **Simpan versi** untuk menyimpan edit manual dan **Buka versi** untuk membuka salinan lama. Riwayat menyimpan hingga 40 versi. Preset dan riwayat tersimpan di browser saat ini; tidak disinkronkan antarperangkat.

### Riset dan analisis draf

Riset punya tiga panel tambahan yang memakai data lokal dan penyedia yang sudah ada:

- **Keyword Intelligence** menghitung istilah dan frasa dari topik, kueri, catatan, kerangka, suara merek, sumber terpilih, hasil SERP yang dimuat, dan draf. Volume atau kesulitan pencarian tidak tersedia, jadi tidak ada angka karangan. Istilah yang belum muncul di draf ditandai sebagai celah.
- **Analisis SERP** memanggil penyedia pencarian yang sama dengan riset, lalu merangkum jumlah hasil, domain, mesin, rentang tanggal, dan kecocokan kueri. Hanya hasil yang benar-benar dikembalikan yang dihitung. Nomor pada daftar hasil adalah urutan hasil dari penyedia, bukan peringkat absolut.
- **Source Manager** meminta server mengekstrak ulang isi tiap sumber terpilih lewat pagar URL yang sama. Status tiap sumber: isi lengkap, isi terbatas, judul/cuplikan, atau URL tidak valid. URL duplikat dideteksi server, dilewati tanpa memakai kuota delapan sumber, dan dilaporkan terpisah di panel.

Di Draf tersedia:

- **SEO Content Analyzer** memeriksa judul, EXCERPT, panjang isi terhadap target, jumlah subjudul, kemunculan kata kunci fokus, panjang kalimat dan paragraf, cakupan kerangka, serta istilah suara merek. Ambang adalah pedoman internal, bukan metrik peringkat.
- **Fact Checker & Evidence Mapping** memetakan kalimat draf ke judul, cuplikan, dan isi sumber terpilih lewat kecocokan kata dan angka. Status klaim: didukung, sebagian, atau tanpa bukti. Ini bantuan pemeriksaan, bukan verifikasi kebenaran.
- **Internal Linking** menerima kandidat tautan `URL | anchor` per baris. Hanya URL internal yang divalidasi server dan anchor yang benar-benar ada di draf yang disarankan. Tautan baru masuk ke draf setelah kamu mencentang dan menekan **Terapkan tautan tercentang**; versi sebelumnya masuk riwayat.

Semua panel memakai `/api/analysis`. Hasil yang selesai setelah draf berubah diabaikan, dan tombol aksi memakai pembatalan serta indikator sibuk yang sama dengan alur menulis.

## Otomasi, publikasi, dan biaya

Panel baru: **04 · Otomasi** (`#automation`), **05 · Publikasi** (`#publishing`), dan **06 · Biaya & Ekspor** (`#usage`). Semua rute Phase 4 melewati pemeriksaan `X-App-Password` seperti rute lama.

- **Bulk generator dan antrean job**: daftar kata kunci per baris menjadi batch job (`generate` atau `workflow`); item kosong dilewati dan dilaporkan. Worker berjalan di proses server yang sama dengan default 2 job paralel (`JOB_CONCURRENCY`, clamp 1–5) dan maksimum 50 item per batch (`MAX_BATCH_ITEMS`, clamp 1–100). Status: `pending`, `running`, `completed`, `failed`, `cancelled`, plus `awaiting-approval`, `publishing`, `needs-reconcile`. Progres/tahap/error aman tersimpan; retry dibatasi `maxAttempts` (default 3); cancel memakai `AbortController`; state yatim dipulihkan saat restart.
- **WordPress publishing**: create/publish ke `/wp-json/wp/v2/posts`, update bila `postId` ada, resolusi kategori/tag (istilah baru hanya dibuat bila diminta), upload featured image multipart, dan uji koneksi `/users/me`. Kata sandi aplikasi dienkripsi AES-256-GCM di `sites.json`; respons API, job, ekspor, dan log/error tidak memuat kata sandi (hanya `hasCredential` atau `[REDACTED]`).
- **Multi-site**: CRUD situs di panel Publikasi. URL wajib HTTPS kecuali `ALLOW_INSECURE_WP=true`. Saat edit, `appPassword` kosong mempertahankan kredensial lama dan `null` menghapusnya. `SITE_SECRET_KEY` wajib sebelum situs berkredensial dapat disimpan. Default per situs (model, bahasa, gaya, sudut, panjang, suara merek, catatan, status WordPress, kategori/tag/author) dipakai saat job dibuat. Hapus ditolak `409` bila ada job atau jadwal aktif untuk situs itu.
- **Scheduler**: menyimpan waktu lokal, zona (default `Asia/Jakarta`), dan `scheduledFor` UTC. Zona tidak dikenal dan waktu yang tidak ada karena DST ditolak `400`; waktu ambigu ditandai `ambiguous`. **Auto-publish nonaktif secara default** (`AUTO_PUBLISH_ENABLED=false`): jadwal due berubah ke `awaiting-approval`. Publish otomatis hanya berjalan bila env aktif, jadwal dibuat dengan `autoPublish: true`, dan job sudah `completed`. Publish manual butuh approval eksplisit. Restart mengubah publish yang belum selesai menjadi `needs-reconcile`, tanpa mengulang otomatis.
- **Token dan biaya**: ledger hanya mencatat `usage` yang dilaporkan provider. Bila tidak ada, token `null` dan `usageAvailable: false` — tidak pernah diisi nol atau dikarang. Biaya hanya dihitung dari `pricing.json` yang dikonfigurasi; tanpa tarif, `cost: null` dan `priced: false`. Ringkasan mendukung `jobId`, `siteId`, `from`, `to`, dan `groupBy=day|provider|model|site`.
- **Ekspor**: `md`, `html`, `json` untuk draf editor, artikel tempelan, atau job tercentang. Metadata SEO (`title`, `excerpt`, `focusKeyword`, `slug`, `wordCount`, `wordpress`) dipertahankan; HTML meng-escape HTML mentah dan hanya menautkan URL `http(s)` tanpa kredensial. Single dan batch (maksimum 100 artikel) didukung.
- **Workflow otomasi**: tahap `research → outline → generate → seo → review → publish`. Default berhenti di `awaiting-approval` sebelum publish; `WORKFLOW_AUTO_APPROVE=true` hanya menandai review selesai otomatis, publish tetap butuh persetujuan/target eksplisit. Error tahap disanitasi, dan retry melanjutkan dari tahap yang sudah selesai.

### Rute API Phase 4

- Situs: `GET/POST /api/sites`, `GET/PUT/PATCH/DELETE /api/sites/:id`, `POST /api/sites/:id/test`
- Job: `GET/POST /api/jobs`, `GET /api/jobs/:id`, `POST /api/jobs/:id/{cancel,retry,approve,publish}`, `POST /api/jobs/batch/:batchId/cancel`
- Jadwal: `GET/POST /api/schedules`, `GET/PATCH/PUT/DELETE /api/schedules/:id`, `POST /api/schedules/:id/{cancel,publish-now}`
- Token/biaya: `GET /api/usage`, `GET/PUT/PATCH/POST /api/pricing`
- Ekspor: `POST /api/export`
- Workflow/otomasi: `GET/POST /api/workflows`, `GET /api/workflows/:id`, `POST /api/workflows/:id/{advance,resume,cancel,approve}`, `GET /api/automation/status`, `POST /api/automation/tick`

### Batasan Phase 4

- Persistensi JSON mengasumsikan satu proses Node; multi-proses/multi-instance tidak didukung tanpa lock eksternal.
- Mode file `0o600`/`0o700` dan fsync direktori bersifat best-effort; di Windows chmod/fsync direktori bisa tidak efektif.
- Tidak ada integrasi WordPress, router, atau pencarian nyata yang diverifikasi; seluruh tes Phase 4 memakai transport tiruan.
- Tidak ada tombol unduh per baris job di UI; ekspor job memakai centang lalu **Ekspor job tercentang**, dan unggah featured image hanya tersedia sebagai fungsi server/test.
- Timer scheduler baru mulai saat server dijalankan lewat `node server.js` (`npm start`); saat diimpor untuk tes, timer tidak berjalan otomatis.

## Deploy dengan aaPanel

Jalankan `node server.js` sebagai proyek Node atau lewat PM2. Arahkan reverse proxy ke `127.0.0.1:3000`. Matikan buffering dengan `proxy_buffering off;` dan atur `proxy_read_timeout 300s;` agar hasil bisa tampil selama penulisan.

Jika domain publik, gunakan HTTPS dan isi `APP_PASSWORD`. Setelah 10 kata sandi salah dalam satu menit, server mengembalikan HTTP 429 untuk IP koneksi tersebut. Di balik reverse proxy, beberapa pengguna bisa berbagi kuota jika koneksi datang dari IP proxy yang sama.

## Pencarian berita
Atur urutan provider lewat `SEARCH_PROVIDERS` (default `searxng,bing,google`). SearXNG dilewati jika `SEARXNG_URL` kosong. Bing mencoba sekali lagi tanpa filter `qft` jika respons awal gagal atau kosong. Hasil mengikuti urutan relevansi provider; hasil tanpa tanggal tetap ditampilkan.

Untuk SearXNG lokal, buka [endpoint JSON](http://localhost:8080/search?q=berita&format=json&categories=news) dan periksa apakah respons HTTP 200 berisi array `results`. Jika format JSON ditolak, periksa apakah `json` diizinkan dalam `search.formats` pada konfigurasi SearXNG. Atur `SEARXNG_URL=http://localhost:8080` di berkas lokal .env dan mulai ulang aplikasi. Pastikan `searxng` ada dalam urutan `SEARCH_PROVIDERS`.

UI menampilkan penyedia yang memasok hasil. Label cadangan muncul jika penyedia yang dicoba sebelumnya gagal atau tidak menghasilkan berita. Hostname penerbit dan mesin yang dilaporkan SearXNG ditampilkan terpisah. Google News memakai hostname dari metadata penerbit RSS; jika tidak tersedia, hostname penerbit ditandai tidak diketahui.
Isi artikel sumber diambil server (paragraf `<p>`), maks 4000 karakter/sumber.
Link Google News tidak bisa di-resolve, jadi hanya judul yang masuk prompt.

Ekstraksi hanya menerima URL HTTP(S) tanpa kredensial. Semua alamat DNS harus publik, dan koneksi memakai alamat yang sudah diperiksa dengan tetap mempertahankan hostname untuk HTTP dan TLS. Setiap pengalihan diperiksa ulang. Batas ekstraksi: tiga pengalihan, delapan detik total, dan 1,5 MB respons HTML per sumber. Jika ekstraksi gagal atau ditolak, API tetap mengembalikan URL asli dengan teks kosong.

## Tes
Jalankan `npm test` (Node 18+). Tes ekstraksi memakai DNS dan transport tiruan, tanpa koneksi jaringan. Tes Phase 3 memakai extractor dan pencarian tiruan, tanpa panggilan keluar. Tes Phase 4 memakai router, pencarian, ekstraksi, dan WordPress tiruan; tidak ada panggilan jaringan nyata.
