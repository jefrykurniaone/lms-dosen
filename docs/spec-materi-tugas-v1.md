# spec: materi dan tugas - membagikan file dan mengumpulkan jawaban

- Spec: `.scratch/lms-materi-tugas/spec-01-materi-tugas.md`
- Map: `.scratch/lms-materi-tugas/map.md`
- Tickets: `.scratch/lms-materi-tugas/issues/01` to `24`
- Copied 2026-12-30, and again 2026-12-31 with the outcome notes, onto `feat/lms-materi-tugas`. The tracker is local and ignored by Git, so these paths exist only on the owner's machine.

---

As of 2026-12-30: written against main @ 544a3d8.

Versi pertama ditulis 2026-12-28 terhadap e7bccb3. Keputusan tambahan disetujui pemilik pada 2026-12-30 ("ya semua").

## Problem statement

Dosen membagikan materi dan menerima tugas lewat banyak jalur, sehingga file tercecer, mahasiswa di luar Kelas bisa ikut membukanya, dan sulit mengetahui siapa yang belum mengumpulkan.

## Solution

Setiap Kelas punya halaman materi dan tugas. Dosen mengunggah materi dan membuat tugas individu atau kelompok dengan deadline. Mahasiswa mengumpulkan file atau link YouTube dari HP, dan dosen langsung melihat siapa yang sudah, terlambat, dan belum.

## Istilah

| Di layar | Di kode | Arti |
|---|---|---|
| Materi | material | Satu file yang dibagikan dosen ke satu Kelas, dengan judul dan urutan. |
| Tugas | assignment | Yang harus dikerjakan mahasiswa satu Kelas sebelum deadline, sendiri atau berkelompok. |
| Lampiran | attachment | File dari dosen yang menempel pada satu tugas. |
| Jawaban | submission | Yang dikumpulkan satu mahasiswa atau satu kelompok untuk satu tugas. Kata kerjanya "mengumpulkan". |
| Kelompok | assignment group | Mahasiswa yang mengerjakan satu tugas bersama. Hanya berlaku untuk tugas itu, dan bukan nama kelas. |
| Terlambat | late | Jawaban yang waktu pengumpulannya sesudah deadline. Dihitung setiap kali dibaca, tidak disimpan. |
| Ditutup | closed | Tugas yang tidak menerima jawaban lagi. Lewat deadline belum berarti ditutup. |
| Ruang file | file storage | Jumlah ukuran semua file yang disimpan aplikasi. |

## Goals and non-goals

Goals:
- File hanya bisa dibuka oleh yang berhak, dan hak itu dicek setiap kali file dibuka.
- Pemakaian file tidak pernah melewati jatah gratis.
- Pengumpulan tugas mudah dilakukan dari HP.
- Setiap layar memenuhi WCAG 2.2 level AA.

Non-goals:
- Penilaian tugas (spec nilai).
- Menyimpan file video, mengedit dokumen, komentar, dan cek plagiarisme.
- Backup file.

## User stories

1. As a dosen, I want mengunggah materi PDF, PPT, atau Word, so that mahasiswa Kelas itu bisa mempelajarinya.
2. As a dosen, I want memberi judul dan mengurutkan materi, so that mudah diikuti per pertemuan.
3. As a dosen, I want mengganti atau menghapus materi, so that kesalahan bisa diperbaiki.
4. As a mahasiswa, I want membuka PDF langsung di aplikasi, so that tidak perlu mengunduh.
5. As a mahasiswa, I want mengunduh PPT dan Word, so that bisa dibuka di aplikasi saya.
6. As a dosen, I want membuat tugas dengan petunjuk, lampiran, dan deadline, so that mahasiswa tahu yang harus dikerjakan.
7. As a dosen, I want menandai tugas sebagai individu atau kelompok, so that pengumpulannya sesuai.
8. As a dosen, I want membagi kelompok per tugas, so that susunannya bisa berbeda.
9. As a dosen, I want menyalin kelompok dari tugas sebelumnya, so that tidak mengulang pembagian.
10. As a dosen, I want melihat mahasiswa yang belum punya kelompok, so that tidak ada yang terlewat.
11. As a mahasiswa, I want mengumpulkan sampai 3 file atau link, so that jawaban saya lengkap.
12. As a mahasiswa, I want mengumpulkan link YouTube, so that tugas video tidak perlu diunggah.
13. As a mahasiswa, I want mengganti jawaban sebelum deadline, so that salah unggah bisa diperbaiki.
14. As a mahasiswa, I want melihat bukti dan waktu pengumpulan, so that saya yakin sudah masuk.
15. As an anggota kelompok, I want satu orang cukup mengumpulkan untuk semua, so that tidak ada pengumpulan ganda.
16. As a mahasiswa, I want tetap bisa mengumpulkan terlambat selama tugas belum ditutup, so that masih ada kesempatan.
17. As a dosen, I want melihat status sudah, terlambat, dan belum, so that tahu siapa yang perlu diingatkan.
18. As a dosen, I want menutup tugas, so that tidak ada lagi yang masuk.
19. As a dosen, I want peringatan sebelum ruang file penuh, so that sempat membersihkan.
20. As a dosen, I want membuka kembali tugas yang ditutup, so that salah tutup bisa diperbaiki.
21. As a pengguna, I want langsung melihat materi saat membuka Kelas, so that tidak perlu mencari.
22. As a dosen, I want mengisi gelar saya sendiri, so that nama saya tampil lengkap.
23. As a mahasiswa, I want melihat nama dosen beserta gelarnya di halaman Kelas, so that tahu siapa pengajarnya.

## Implementation decisions

**Semua file lewat aplikasi.** Bucket R2 bersifat private, dan unggah maupun unduh melewati Worker secara streaming, tanpa URL langsung ke R2. *Kenapa:* hak akses dicek di setiap pembukaan, dan batas 100.000 request per hari di Workers gratis sekaligus menahan pemakaian R2 di bawah jatah baca 10 juta per bulan.

**Satu alamat dan satu pemeriksaan untuk semua file.** Materi, lampiran, dan jawaban dibuka lewat alamat yang bentuknya sama, dan hak bukanya ditentukan di satu tempat:

| File | Dosen pemilik Kelas | Mahasiswa dengan Pendaftaran aktif |
|---|---|---|
| Materi dan lampiran | ya | ya |
| Jawaban individu | ya | hanya pemiliknya |
| Jawaban kelompok | ya | hanya anggota kelompok itu saat ini |

Selain itu jawabannya 404, sama dengan file yang tidak ada. Pengunjung tanpa login mendapat 401. *Kenapa:* satu tempat lebih mudah dibuktikan benar daripada satu pemeriksaan per layar.

**Batas file.**

| Hal | Batas |
|---|---|
| Materi dan lampiran tugas | 25 MB per file |
| Lampiran | 3 file per tugas |
| Jawaban | 3 file atau link, 10 MB per file |
| Unggahan mahasiswa | 30 file per tanggal WIB. Link tidak dihitung |
| Total ruang | peringatan di 7 GB, ditolak di 9 GB |

*Kenapa:* R2 gratis sampai 10 GB dan tidak punya batas tagihan sendiri. Ruang dipesan di database sebelum file diterima, jadi dua unggahan bersamaan tidak bisa sama-sama melewati batas. MB dan GB dihitung desimal. Dari 9 GB itu, 0,5 GB selalu dianggap terpakai untuk salinan backup database.

**Daur hidup file.**

```
dipesan    -> ruangnya tercatat, isinya sedang diunggah
tersimpan  -> isinya sudah diperiksa, belum dipakai
dipakai    -> menempel pada materi, lampiran, atau jawaban
dihapus    -> tidak bisa dibuka lagi, menunggu hilang dari R2
```

Ruang terpakai adalah jumlah ukuran file di keempat keadaan, dan catatannya baru hilang setelah filenya hilang dari R2. File yang tidak jadi dipakai dibersihkan setelah 24 jam, saat ada unggahan berikutnya, tanpa jadwal terpisah. *Kenapa:* ruang yang tercatat tidak pernah lebih kecil dari isi R2, juga kalau unggahan terputus.

**Jenis file.** PDF, PPT, PPTX, DOC, dan DOCX. Ekstensi dan tanda awal isi file harus cocok. Tanda awal dibaca kembali dari R2 setelah file tersimpan, bukan sambil mengalir. *Kenapa:* memeriksa setiap potongan memakan jatah CPU. Nama asli disimpan di database, sedangkan nama di R2 acak. PPT dan Word selalu diunduh, karena penampil Office online membutuhkan URL publik.

**PDF dibuka di aplikasi dengan pdf.js**, dimuat hanya saat PDF dibuka, dan tombol unduh selalu ada. *Kenapa:* menurut caniuse, Chrome Android tidak menampilkan PDF di dalam halaman, dan iPhone hanya menampilkan halaman pertamanya. File diambil sekali utuh, bukan per potongan, supaya satu pembukaan hanya memakai satu request. Spec nilai memakai penampil yang sama.

**Link YouTube** hanya menerima alamat `https` dari `youtube.com` dan `youtu.be`, dan dibuka di tab baru.

**Halaman Kelas.** Kelas terbuka di Materi untuk semua. Menu dosen adalah Materi, Tugas, Mahasiswa, dan Pengaturan. Menu mahasiswa adalah Materi dan Tugas. Materi dan tugas langsung terlihat mahasiswa begitu disimpan, tanpa draf.

**Deadline** wajib diisi, memakai jam server, dan ditampilkan serta diketik dalam WIB. Saat tugas dibuat deadline harus di masa depan; setelah itu boleh diubah ke kapan saja.

```
sebelum deadline            -> jawaban bisa dikirim dan diganti
lewat deadline, masih buka  -> jawaban tepat waktu terkunci
                               yang belum mengumpulkan bisa mengirim, bertanda "Terlambat"
                               jawaban terlambat bisa diganti sampai dinilai atau tugas ditutup
tugas ditutup               -> tidak ada kiriman baru, sampai dosen membukanya lagi
```

Memajukan atau memundurkan deadline menghitung ulang tanda "Terlambat". Bagian "sampai dinilai" ditambahkan spec nilai; di run ini batasnya hanya tugas ditutup.

**Mengumpulkan** terdiri dari dua langkah: file diunggah satu per satu, lalu tombol "Kumpulkan" mengirim semuanya sebagai satu jawaban. Waktu pengumpulan adalah saat tombol itu diterima server. *Kenapa:* koneksi HP yang putus di tengah unggahan tidak meninggalkan jawaban setengah jadi.

**Penggantian jawaban** menyimpan yang baru lebih dulu, lalu menghapus file lama yang tidak dipakai lagi. Hanya versi terakhir yang disimpan, untuk menghemat ruang. Jawaban bisa diganti tetapi tidak bisa ditarik sampai kosong. Kalau jawaban sudah berubah sejak layar dibuka, misalnya karena anggota lain mengirim, kiriman ditolak dan pengirim melihat jawaban terbaru dulu.

**Kelompok** melekat pada tugas. Satu mahasiswa berada di paling banyak satu kelompok per tugas. Jawaban dimiliki kelompok, setiap anggota boleh mengirim dan mengganti, dan pengirimnya dicatat. Menyalin kelompok melewati mahasiswa yang sudah dikeluarkan dari Kelas.

- Anggota boleh dipindah walaupun jawaban sudah masuk. Jawaban tetap milik kelompok lamanya, dan yang pindah mengikuti kelompok barunya.
- Kelompok yang sudah punya jawaban tidak bisa dihapus.
- Jenis tugas (individu atau kelompok) terkunci setelah ada jawaban.
- Mahasiswa tanpa kelompok belum bisa mengumpulkan, dan layarnya meminta ia menghubungi dosen.

**Mahasiswa yang dikeluarkan** tidak muncul di daftar pengumpulan, tetapi jawaban dan filenya tetap tersimpan.

**Menghapus** materi atau tugas ikut menghapus filenya dari R2 dan mengembalikan ruangnya. Setiap penghapusan meminta konfirmasi, dan tugas yang sudah punya jawaban menyebut jumlah jawabannya. Kelas yang masih punya materi atau tugas tidak bisa dihapus.

**File tidak di-backup.** *Kenapa:* salinan di R2 menggandakan pemakaian, dari perkiraan 4,8 GB menjadi 9,6 GB per semester, dan melewati batas. R2 sendiri dirancang untuk ketahanan 99,999999999% per tahun, tetapi tidak melindungi dari penghapusan. Akibatnya diterima pemilik: file yang dihapus tidak bisa dikembalikan. Karena database bisa dipulihkan ke waktu lain sedangkan file tidak, ada skrip yang mencocokkan keduanya.

**Bucket dibuat manual** di Asia-Pasifik, terpisah untuk uji dan produksi, dan deploy berhenti sebelum mengubah apa pun kalau bucket itu belum ada. *Kenapa:* deploy bisa membuatnya otomatis, tetapi tanpa lokasi, dan petunjuk lokasi hanya berlaku saat bucket pertama kali dibuat.

**CPU diukur di Cloudflare asli** segera setelah unggah dan buka materi jadi, dan sebelum fitur jawaban dibangun. Aturan lolos (pemilik, 2026-12-30): 100 unggah dan 100 unduh file 25 MB, dan untuk masing-masing semua dijawab benar, tidak ada yang dihentikan karena batas Cloudflare, minimal 95 tercatat, dan paling banyak 2 yang tercatat di atas 8 ms. Kalau tidak lolos, run berhenti dan pemilik memutuskan.

**CI dibagi menjadi pekerjaan paralel**: pemeriksaan kode, browser ukuran HP, dan browser ukuran laptop. Check `Verify` tetap ada dan hanya hijau kalau ketiganya hijau, jadi aturan `main` tidak berubah. *Kenapa:* test browser memakai 8 sampai 9,5 menit dari batas 20 menit, dan spec ini menambahnya.

**Gelar dosen** (ditambahkan 2026-12-30) terdiri dari gelar depan dan gelar belakang. Keduanya opsional, dan hanya dosen itu sendiri yang bisa mengubahnya, di halaman Profil. Nama dan username tidak bisa diubah di sana. Gelar tampil di setiap tempat nama dosen muncul: di header dosen, dan di rincian Kelas yang dilihat mahasiswa (keputusan pemilik, 2026-12-30).

Hak akses, bentuk error, bahasa, tampilan, dan WCAG mengikuti spec fondasi.

## Testing decisions

- **API dengan D1 dan R2 lokal (utama).** Menangkap file Kelas lain yang terbuka, batas ruang yang bocor saat unggahan bersamaan, jenis file palsu, dan aturan deadline. Waktu dikendalikan test, tidak menunggu jam asli. Tidak menangkap pemakaian CPU.
- **Browser untuk alur penting.** Unggah dari layar HP, penggantian jawaban, dan PDF yang terbuka di aplikasi. Tidak menangkap perilaku iPhone asli.
- **Cloudflare asli** hanya untuk mengukur CPU.

Setiap alamat file diuji sebagai mahasiswa Kelas lain, anggota kelompok lain, mahasiswa yang sudah dikeluarkan, dan pengunjung tanpa login.

## Success criteria

- Alamat file yang disalin ke mahasiswa Kelas lain menjawab 404.
- Unggahan yang melewati 9 GB ditolak dengan pesan yang jelas, dan ruang terpakai di aplikasi sama dengan isi R2.
- Mahasiswa bisa mengumpulkan file 10 MB dari HP dan melihat waktu pengumpulannya.
- Satu pengumpulan kelompok terlihat oleh semua anggotanya.
- Pengukuran CPU lolos menurut aturan di atas.
- Pemeriksaan WCAG otomatis menghasilkan 0 pelanggaran di layar baru.

## Out of scope

Penilaian, notifikasi, pembersihan file per semester, backup file, komentar, cek plagiarisme, dan penyimpanan video.

## Further notes

- Hitungan kasar: 240 mahasiswa x 4 tugas x 5 MB = 4,8 GB per semester. Angka sebenarnya belum dikonfirmasi dosen.
- Belum terbukti: 25 MB dalam batas CPU 10 ms, dan penampil PDF di iPhone asli. pdf.js versi lama ("legacy") menyebut Chrome 125 dan Safari 18 sebagai batas terendahnya; HP yang lebih tua memakai tombol unduh.

## Catatan hasil

Ditulis 2026-12-31, saat run `lms-materi-tugas` ditutup. Bagian di atas adalah rencana; bagian ini mencatat apa yang benar-benar dibuat.

**Yang selesai.** Semua user story punya implementasi di `feat/lms-materi-tugas`. Semua kode berjalan di lingkungan lokal. Versi sampai unggah dan buka materi pernah di-deploy ke lingkungan uji. Produksi belum di-deploy.

**Status success criteria:**

| Kriteria | Status per 2026-12-31 |
|---|---|
| Alamat file yang disalin ke mahasiswa Kelas lain menjawab 404 | Terbukti di test dan di browser |
| Unggahan yang melewati 9 GB ditolak, dan ruang terpakai sama dengan isi R2 | Terbukti di test dengan R2 lokal, termasuk unggahan bersamaan. Skrip pencocoknya pernah dijalankan di lingkungan uji. Di walk, menghapus tugas dan materi mengembalikan angkanya persis |
| Mengumpulkan file 10 MB dari HP dan melihat waktunya | Terbukti di browser berukuran HP, belum di HP asli |
| Satu pengumpulan kelompok terlihat oleh semua anggotanya | Terbukti di test dan di browser |
| Pengukuran CPU lolos | **Tidak terpenuhi untuk unggah 25 MB, dan diterima pemilik.** Lihat di bawah |
| WCAG otomatis 0 pelanggaran di layar baru | Terbukti di mode terang dan gelap |

**Yang berbeda dari rencana:**

- **CPU unggah 25 MB.** Aturannya paling banyak 2 dari 100 di atas 8 ms. Pengukuran pertama menemukan 25. Setelah teks SQL di jalur unggah dan unduh disusun sekali saja, hasilnya 5. Semua permintaan tetap berhasil, dan pemilik menerimanya. Unduh 25 MB, unggah 5 MB, dan unduh 5 MB lolos. Batas file tetap 25 MB, dengan risiko sesekali unggahan besar gagal dan harus diulang. Rinciannya di `docs/cpu-gate.md`.
- **Belum diukur di Cloudflare:** pengumpulan jawaban, daftar status, penghapusan tugas, dan nama dosen yang ikut dibaca bersama Kelas.
- **Waktu pengumpulan** adalah saat server selesai menerima isi kirimannya, bukan saat permintaannya mulai. Kalau tidak, waktunya bisa diakali.
- **Menghapus tugas** mengirim jumlah jawaban yang dilihat dosen. Kalau jumlahnya sudah berubah, tidak ada yang dihapus dan dosen diminta memeriksa lagi.
- **Kiriman yang ditolak** selalu menyebut alasannya di atas bukti pengumpulan, dan file yang belum terkirim tetap ada.

**Tambahan di luar rencana:** gelar dosen dengan halaman Profil, nama dosen di rincian Kelas mahasiswa, pertanyaan sebelum meninggalkan halaman dengan file yang belum terkirim, dan daftar pengumpulan yang ikut berubah saat kelompok diubah.

**Diketahui dan diterima:**

- Mahasiswa yang dipindah sebelum kedua kelompok punya jawaban mengumpulkan untuk kelompok barunya tanpa pemberitahuan khusus. Bukti kumpulnya menyebut kelompok yang benar.
- Setelah membuka PDF jawaban, tombol Kembali mempertahankan saringan, tetapi dosen mendarat di atas halaman.
- Belum dicoba: Safari di iPhone, HP asli, dan pembaca layar.
