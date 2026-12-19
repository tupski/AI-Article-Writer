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

## Tulis artikel

AI Editorial Studio membagi pekerjaan menjadi Brief, Riset, dan Draf. Gunakan navigasi samping atau tombol Navigasi pada layar kecil. Atur model, bahasa, gaya, dan panjang di Brief. Di Riset, pilih hingga delapan sumber dan buka cuplikan yang tersedia. Di Draf, tulis, perpanjang, edit, atau pratinjau Markdown sebelum menyalin atau mengunduhnya. Bilah atas menampilkan topik, model, status simpan lokal, dan kemajuan operasi. Stop membatalkan permintaan browser sejak tahap pencarian atau ekstraksi hingga streaming.

Isi topik dan pilih model. Atur bahasa, gaya, sudut pandang, dan panjang sesuai kebutuhan. Untuk memakai berita sebagai sumber, klik **Cari berita** dan pilih hasil sebelum klik **Tulis artikel**. Draf muncul selama proses penulisan. Kamu bisa mengedit, melihat pratinjau, memperpanjang, menyalin, atau mengunduhnya sebagai Markdown.

### Alur editorial

Di Brief, masukkan domain di **Website**, atur preferensi dan **Suara merek**, lalu klik **Simpan preset**. Untuk memakai pengaturan yang sama lagi, pilih domain dan klik **Muat preset**. **Buat kerangka AI** mengisi kerangka yang bisa diedit sebelum menulis artikel. Generator memakai kerangka dan suara merek dari Brief.

Di Draf, klik **Cari alternatif judul**, pilih judul, lalu klik **Pakai judul**. Untuk merevisi satu paragraf, letakkan kursor di paragraf dalam editor Markdown, isi instruksi jika perlu, lalu klik **Revisi paragraf di posisi kursor**. Gunakan **Simpan versi** untuk menyimpan edit manual dan **Buka versi** untuk membuka salinan lama. Riwayat menyimpan hingga 40 versi. Preset dan riwayat tersimpan di browser saat ini; tidak disinkronkan antarperangkat.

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
Jalankan `npm test` (Node 18+). Tes ekstraksi memakai DNS dan transport tiruan, tanpa koneksi jaringan.
