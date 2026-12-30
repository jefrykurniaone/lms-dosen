# spec: fondasi - login, Kelas, dan aplikasi yang online

- Spec: `.scratch/lms-fondasi/spec-01-fondasi.md`
- Map: `.scratch/lms-fondasi/map.md`
- Tickets: `.scratch/lms-fondasi/issues/01` to `20`
- Copied 2026-12-30 onto `feat/lms-fondasi`. The tracker is local and ignored by Git, so these paths exist only on the owner's machine.

---

As of 2026-12-28: written against main @ e7bccb3.

## Problem statement

Dosen mengajar beberapa mata kuliah di beberapa prodi, dan belum punya satu tempat online yang hanya bisa dibuka mahasiswanya sendiri. Sebelum materi, tugas, dan nilai bisa ditaruh di sana, harus ada aplikasi yang online dengan biaya Rp0, akun untuk dosen dan mahasiswa, dan aturan tegas tentang siapa boleh membuka Kelas mana.

## Solution

Dosen login, membuat Kelas, lalu mengimpor daftar mahasiswa dari Excel. Aplikasi membuat akun dan password awal acak, dan dosen mengunduh daftarnya sekali untuk dibagikan. Mahasiswa login dengan NIM, wajib mengganti password, lalu melihat hanya Kelas tempat ia terdaftar. Mahasiswa yang lupa password dibantu dosen dengan password baru hasil generate.

## Istilah

- **Prodi**: program studi.
- **Rombel**: kelompok mahasiswa yang kuliah bersama, misalnya 1A. Kata ini tidak muncul di layar; kolomnya bertuliskan "Nama kelas (contoh: 1A)".
- **Semester**: tahun ajaran ditambah ganjil atau genap.
- **Kelas**: satu perkuliahan, yaitu mata kuliah + prodi + Semester + rombel. Kelas adalah batas akses.
- **Pendaftaran**: hubungan satu mahasiswa dengan satu Kelas. Mahasiswa yang mengulang mendapat Pendaftaran baru di Kelas baru, dan Pendaftaran lamanya tetap ada.

## Goals and non-goals

Goals:
- Aplikasi online di Cloudflare paket gratis, dan terbukti muat di batas CPU 10 ms per request.
- Mahasiswa tidak bisa membaca data Kelas lain, termasuk lewat URL atau panggilan API langsung.
- Dosen mengelola Kelas, mahasiswa, dan password tanpa bantuan developer.
- Setiap layar memenuhi WCAG 2.2 level AA.
- Database punya backup mingguan yang pemulihannya sudah pernah dicoba.

Non-goals:
- Materi, tugas, nilai, notifikasi, dan arsip (spec lain).
- Banyak dosen. Setiap Kelas mencatat dosen pemiliknya, tetapi tidak ada layar kelola dosen.
- Login Google, email, dan reset password mandiri lewat email.

## User stories

1. As a dosen, I want login dengan username dan password, so that hanya saya yang mengelola Kelas.
2. As a dosen, I want membuat prodi, mata kuliah, dan Semester sendiri, so that perubahan kurikulum tidak butuh developer.
3. As a dosen, I want membuat mata kuliah gabungan maupun terpisah, so that perbedaan antar-prodi tertampung.
4. As a dosen, I want membuat Kelas dari mata kuliah, prodi, Semester, dan nama kelas, so that akses mahasiswa terbatas per perkuliahan.
5. As a dosen, I want melihat semua Kelas saya di sidebar per Semester, so that saya cepat berpindah.
6. As a dosen, I want mengimpor mahasiswa dari Excel berisi NIM dan nama, so that saya tidak mengetik satu per satu.
7. As a dosen, I want melihat pratinjau impor beserta baris yang bermasalah, so that kesalahan ketahuan sebelum disimpan.
8. As a dosen, I want mahasiswa yang sudah punya akun cukup didaftarkan ke Kelas baru, so that ia tetap memakai satu akun.
9. As a dosen, I want mengunduh daftar password awal, so that bisa saya bagikan ke mahasiswa.
10. As a dosen, I want menambah satu mahasiswa secara manual, so that mahasiswa susulan tidak perlu Excel.
11. As a dosen, I want membuat password baru untuk mahasiswa yang lupa, so that ia bisa masuk lagi hari itu juga.
12. As a dosen, I want mengeluarkan mahasiswa dari Kelas, so that ia tidak bisa lagi membukanya.
13. As a mahasiswa, I want login dengan NIM, so that saya tidak perlu membuat akun atau punya email.
14. As a mahasiswa, I want mengganti password awal saat pertama masuk, so that hanya saya yang mengetahuinya.
15. As a mahasiswa, I want melihat hanya Kelas saya, so that tidak bingung dengan Kelas lain.
16. As a mahasiswa, I want memakai aplikasi dari HP, so that tidak butuh laptop.
17. As a pengguna, I want memilih Bahasa Indonesia atau Inggris, so that tampilannya sesuai saya.
18. As a pengguna, I want mode terang sebagai default dan mode gelap sebagai pilihan, so that tampilannya nyaman di mata.
19. As a pengguna keyboard atau screen reader, I want setiap layar bisa dipakai tanpa mouse, so that saya tidak terhalang.
20. As a pemilik aplikasi, I want membuat atau memulihkan akun dosen lewat satu perintah, so that dosen yang lupa password bisa dibantu.
21. As a pemilik aplikasi, I want backup database tiap minggu, so that data tidak hilang karena satu kesalahan.
22. As a pemilik aplikasi, I want menyerahkan akun hosting ke orang lain tanpa memindahkan data, so that serah terima mudah.

## Implementation decisions

**Hosting.** Satu Worker utama di Cloudflare menyajikan tampilan dan API, dengan D1 untuk data dan R2 untuk file. *(Hasil: R2 baru dipakai untuk backup. Bucket file menyusul bersama spec materi.)* Backup berjalan di Worker kecil yang terpisah, karena Worker buatan SvelteKit tidak bisa menerima jadwal. Semuanya berada di akun Cloudflare khusus aplikasi ini. *Kenapa:* serah terima cukup dengan mengundang pemilik baru; tidak ada cara resmi yang ditemukan untuk memindahkan Worker, D1, atau R2 antar-akun. Alamat memakai `workers.dev` yang gratis. D1 dibuat dengan petunjuk lokasi Asia-Pasifik sejak awal, karena jarak ke database terasa di setiap halaman.

**Tampilan dirender di browser.** SvelteKit dengan Svelte 5 berjalan tanpa server rendering, dan server hanya melayani API lewat endpoint SvelteKit. Halaman disajikan sebagai file statis, jadi membukanya tidak memakai jatah request maupun CPU. *Kenapa:* cek sesi saja sudah memakan 2,3 sampai 2,9 ms dari 10 ms pada pengukuran lokal. Development memakai Node.js. Kode aplikasi tidak memakai API khusus Node atau Bun yang tidak ada di Workers.

**Gerbang CPU.** Sebelum fitur lain dibangun, login dan cek sesi diukur di server Cloudflare asli. Lolos jika p99 CPU paling tinggi 8 ms dari minimal 200 request per operasi, tanpa Error 1102. Kalau gagal, endpoint SvelteKit diganti API yang lebih ramping, dan tampilannya tetap. *(Hasil: aturan ukurnya berubah menjadi 500 request per operasi, lihat Catatan hasil.)*

**Login.** Better Auth dengan plugin username, versi dikunci persis. Pendaftaran mandiri dimatikan. Better Auth mewajibkan email, jadi kolom itu diisi alamat internal pada domain `.invalid` yang tidak pernah ditampilkan.

**Password.** Hash berat berjalan di browser, bukan di server:

```
kunci    = PBKDF2-SHA256(password, salt = konstanta aplikasi + username ternormalisasi, 600.000 iterasi)
tersimpan = HMAC-SHA256(rahasia server, kunci)
```

*Kenapa:* hash bawaan Better Auth memakan 80,5 ms dan PBKDF2 100.000 iterasi 11,75 ms pada pengukuran lokal, sedangkan HMAC 0,65 ms. Akibatnya:
- Server tidak pernah menerima password asli, jadi kekuatan password (minimal 8 karakter, bukan password umum) diperiksa di browser.
- Username menjadi bagian dari salt, jadi mengubah NIM selalu menghasilkan password baru.
- Rahasia server yang hilang membuat semua password tidak berlaku. Pemilik menyimpan salinannya di luar Cloudflare.

**Password hasil generate** berisi 12 karakter acak tanpa huruf yang mirip (seperti O dan 0), dibuat di browser dosen, dan ditampilkan atau diunduh sekali. Akun dengan password ini wajib menggantinya. Kewajiban itu ditegakkan server: semua API lain menolak sampai password diganti. Reset mencabut semua sesi dan membuka kunci akun.

**Salah password.** Lima kali berturut-turut mengunci akun 15 menit. Hitungannya disimpan di database per akun, bukan per alamat IP. *Kenapa:* satu kelas sering berbagi satu WiFi. Pesan gagal sama untuk NIM tidak dikenal, password salah, dan akun terkunci, supaya tidak membocorkan NIM yang terdaftar.

**Sesi.** Berlaku 7 hari, disimpan di cookie `HttpOnly`, `Secure`, `SameSite=Lax`.

**Akun dosen** dibuat dan dipulihkan lewat perintah yang dijalankan pemilik akun Cloudflare. Perintah itu mencetak tautan sekali pakai yang berlaku 1 jam, lalu dosen mengisi password barunya sendiri. *Kenapa:* perintah tidak perlu mengetahui rahasia server.

**Hak akses** diputuskan di satu modul yang dipakai semua endpoint Kelas. Dosen harus pemilik Kelas, dan mahasiswa harus punya Pendaftaran aktif. Yang tidak berhak menerima 404, bukan 403, supaya keberadaan Kelas tidak bocor.

**Data.** Prodi, mata kuliah, Semester, Kelas (dengan dosen pemilik), mahasiswa, dan Pendaftaran. Kombinasi mata kuliah, prodi, Semester, dan nama kelas bersifat unik per dosen. NIM disimpan sebagai teks karena bisa diawali nol, dan satu NIM hanya punya satu akun. Mengeluarkan mahasiswa menonaktifkan Pendaftaran, tidak menghapusnya. Skema dikelola Drizzle.

**Impor Excel** dibaca di browser dan dikirim bertahap. Satu file untuk satu Kelas, dengan kolom NIM dan nama. Pratinjau menandai baris baru, sudah punya akun, sudah terdaftar, atau bermasalah (NIM kosong, NIM ganda, nama kosong). Nama yang berbeda dari akun yang ada ditampilkan dan tidak ditimpa otomatis. Library-nya `read-excel-file` dan `write-excel-file`; ExcelJS tidak dipakai karena rilis stabil terakhirnya Oktober 2023.

**Bentuk error API** seragam: kode yang bisa dibaca mesin, pesan, status, dan rincian per kolom. Pesan untuk pengguna diterjemahkan di tampilan.

**Bahasa.** Paraglide, Indonesia sebagai default dan Inggris sebagai pilihan. Tidak ada teks yang ditulis langsung di komponen.

**Tampilan.** shadcn-svelte dan Tailwind, huruf IBM Plex Sans. Mode terang berlaku untuk semua orang; mode gelap hanya lewat tombol, dan pilihannya diingat di perangkat. Layar mahasiswa berupa satu kolom bergaya buku nilai dengan garis tipis. Layar dosen berupa sidebar per Kelas, panel kerja, dan panel rincian di kanan. Warna dasarnya:

```css
--latar: light-dark(#f3f4f5, #1d1e20);
--panel: light-dark(#ffffff, #262729);
--teks: light-dark(#14171a, #dcdddf);
--teks-redup: light-dark(#59616a, #a9abaf);
--garis: light-dark(#e2e5e8, #37393c);
--batas-kontrol: light-dark(#7d858d, #85888d);
--aksen: light-dark(#1546c9, #a9bbe3);
--peringatan: light-dark(#b3261e, #e3aaa3);
```

`--garis` hanya untuk pemisah. Batas input dan tombol memakai `--batas-kontrol`, karena WCAG AA meminta kontras 3:1 untuk batas kontrol.

**WCAG 2.2 AA** berlaku untuk setiap layar: kontras teks 4,5:1, kontras kontrol 3:1, fokus terlihat, semua fungsi lewat keyboard, target sentuh minimal 24 px, label pada setiap input, dan tetap terbaca pada lebar 320 px.

**Backup.** Setiap Minggu pukul 02.00 WIB, database diekspor ke bucket R2 khusus backup dan 8 salinan terakhir disimpan. *Kenapa bucket sendiri:* pembersihan salinan lama tidak akan pernah menyentuh file kuliah. D1 juga bisa dikembalikan ke titik mana pun dalam 7 hari terakhir. Langkah pemulihan ditulis dan dicoba sekali.

**CI.** Lint, pemeriksaan tipe, test, build, coverage minimal 80%, dan SonarCloud berjalan di GitHub Actions. Deploy berjalan dari CI setelah perubahan masuk ke `main`. *(Hasil: workflow-nya siap, belum pernah berjalan. Deploy produksi pertama dikerjakan manual oleh pemilik.)* Husky dan lint-staged berjalan sebelum commit.

## Testing decisions

Test yang baik memeriksa perilaku dari luar: request masuk, jawaban dan isi database keluar. Tidak ada test yang memeriksa fungsi internal atau panggilan ke mock buatan sendiri.

- **API dengan D1 dan R2 lokal di runtime Workers (utama).** Menangkap akses lintas Kelas, kewajiban ganti password, penguncian, dan impor. Tidak menangkap masalah tampilan.
- **Browser untuk alur penting.** Dosen login, mengimpor, lalu mahasiswa login dan mengganti password. Termasuk pemeriksaan WCAG otomatis. Menangkap hash di browser yang tidak cocok dengan server.
- **CPU di Cloudflare asli.** Diukur setelah deploy, bukan di CI, karena PC tidak mewakili server mereka.

Setiap endpoint Kelas punya test untuk mahasiswa Kelas lain, mahasiswa yang sudah dikeluarkan, dan pengunjung tanpa login. Belum ada contoh test di repo ini. *(Per 2026-12-28. Hasil: 549 test dan 148 test browser.)* Cara uji API sudah dibuktikan di kerangka percobaan pada 2026-12-29: endpoint hasil build berjalan di runtime Workers dengan D1 lokal, dan coverage terbaca sampai ke baris sumber.

## Success criteria

- Dosen bisa membuat Kelas dan mengimpor 40 mahasiswa tanpa bantuan developer.
- Mahasiswa yang diimpor bisa login dari HP, mengganti password, dan hanya melihat Kelasnya.
- Setiap endpoint Kelas menjawab 404 untuk mahasiswa yang tidak terdaftar.
- p99 CPU login dan cek sesi paling tinggi 8 ms di Cloudflare.
- Pemeriksaan WCAG otomatis menghasilkan 0 pelanggaran, dan setiap alur selesai hanya dengan keyboard, di mode terang dan gelap.
- Satu backup berhasil dipulihkan ke database kosong dengan jumlah baris yang sama.
- Tagihan Cloudflare Rp0.

## Out of scope

Materi, tugas, nilai, notifikasi, arsip, banyak dosen, login Google, email, domain sendiri, dan aplikasi native.

## Further notes

- R2 mungkin meminta kartu saat diaktifkan. Pemilik bersedia memasangnya.
- R2 tidak punya batas tagihan yang bisa disetel, jadi batasnya ditegakkan aplikasi (spec materi dan tugas). Budget alert dipasang sebagai alarm tambahan.
- Pengukuran lokal memakai Better Auth 1.7.32 dengan penyimpanan memori, bukan D1.
- Uji undangan Super Administrator dilakukan sebelum ada data asli, karena sumber di forum bertentangan dengan dokumentasi.

## Catatan hasil

Ditulis 2026-12-30, saat run `lms-fondasi` ditutup. Bagian di atas adalah rencana per 2026-12-28; bagian ini mencatat apa yang benar-benar dibuat.

**Yang selesai.** Semua user story punya implementasi di `feat/lms-fondasi`. Semua kode berjalan di lingkungan lokal, dan versi sampai impor mahasiswa pernah di-deploy ke lingkungan uji. Produksi belum di-deploy.

**Status success criteria:**

| Kriteria | Status per 2026-12-30 |
|---|---|
| Dosen mengimpor 40 mahasiswa sendiri | Terbukti di test browser dengan data fiktif |
| Mahasiswa login dari HP dan ganti password | Terbukti di browser berukuran HP. Login dosen juga dicoba di HP asli |
| 404 untuk mahasiswa yang tidak terdaftar | Terbukti di test dan di browser |
| p99 CPU login dan cek sesi maksimal 8 ms | Login lolos aturan pemilik (6,30 ms). Cek sesi diterima pemilik, bukan lolos resmi. Lihat di bawah |
| WCAG otomatis 0 pelanggaran | Terbukti di mode terang dan gelap. Alur keyboard diuji untuk login, membuat Kelas, ganti password, reset, dan mengeluarkan mahasiswa; impor dan tambah manual belum |
| Satu backup dipulihkan dengan jumlah baris sama | Terbukti sekali di lingkungan uji. Saat itu tabel Kelas dan Pendaftaran masih kosong, dan jadwal mingguannya belum pernah berjalan sendiri |
| Tagihan Rp0 | Belum bisa dibuktikan sebelum produksi berjalan |

**Yang berbeda dari rencana:**

- **Gerbang CPU.** Aturannya menjadi 500 request per operasi, dan request yang tidak tercatat dihitung paling lambat. Skripnya menjawab "tidak ada putusan", karena analytics Cloudflare kehilangan sekitar 1,2% baris. Dari yang tercatat, p99 login 6,76 ms dan cek sesi 6,57 ms, dan pemilik menerimanya.
- **CPU login diukur ulang** pada 2026-12-30, karena login yang berhasil sekarang memakai 4 query database, sebelumnya 3. Aturan pemilik ditetapkan sebelum ada angka: 500 login, minimal 95% tercatat, p99 dari yang tercatat maksimal 8 ms. Hasilnya lolos: semua dijawab benar, 481 tercatat, p99 6,30 ms, dan 2 di atas 8 ms.
- **CPU impor.** Impor dikirim 10 mahasiswa per tahap. Dari 100 tahap, 99 tercatat dan 2 di atas 8 ms, tanpa Error 1102. Pemilik menerimanya.
- **Penguncian akun** dipasang di luar Better Auth, dan hanya endpoint yang diizinkan yang terbuka.
- **Backup** memakai Cron Trigger yang memulai Workflow, karena jadwal bawaan Workflow butuh paket berbayar. Setelah pemulihan, tabel sesi dikosongkan, jadi semua orang login ulang.
- **Reset password** hanya berlaku untuk mahasiswa yang masih aktif di Kelas. Yang sudah dikeluarkan diaktifkan kembali dulu.
- **Serah terima.** Menurut pemilik, akun kedua bisa mengurus hosting. Akun itu tetap menjadi akun cadangan pemilik.

**Tambahan di luar rencana:** pengalihan ke HTTPS, menu burger di HP, toast error yang tetap tampil sampai ditutup, dan perlindungan saat password diganti bersamaan dengan login atau reset.

**Diketahui dan diterima:**

- Tautan aktivasi baru untuk dosen mengakhiri semua sesinya, tetapi password lama masih berlaku sampai password baru disimpan lewat tautan itu.
- Mahasiswa boleh memakai lagi password lamanya setelah reset.
- Tampilan belum dicoba di Safari iPhone.
