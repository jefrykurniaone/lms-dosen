# spec: nilai - bobot, input, publikasi, dan nilai akhir

- Spec: `.scratch/lms-nilai/spec-01-nilai.md`
- Map: `.scratch/lms-nilai/map.md`
- Tickets: `.scratch/lms-nilai/issues/01` to `18`
- Copied 2026-12-31 onto `feat/lms-nilai`, and again on 2027-01-01 with the delivery notes. The tracker is local and ignored by Git, so these paths exist only on the owner's machine.

---

As of 2026-12-31: written against main @ 9032f1c.

Versi pertama ditulis 2026-12-28 terhadap e7bccb3, sebelum ada kode. Keputusan tambahan dan perubahannya disetujui pemilik pada 2026-12-31.

## Problem statement

Komponen dan bobot nilai berbeda di setiap prodi, dan nilai kelompok harus disalin ke setiap anggota. Menghitungnya dengan tangan memakan waktu dan rawan salah, sementara mahasiswa tidak punya tempat untuk melihat nilainya sendiri.

## Solution

Dosen mengatur komponen, bobot, dan daftar penilaian sekali untuk semua Kelas paralel. Nilai diketik di satu tabel atau sambil membaca jawaban, grade rubrik muncul otomatis, dan nilai akhir terhitung sendiri. Setelah dosen menerbitkan sebuah penilaian, setiap mahasiswa melihat nilainya sendiri.

## Istilah

| Di layar | Di kode | Arti |
|---|---|---|
| Skema penilaian | grading scheme | Komponen, bobot, daftar penilaian, batas grade, dan batas huruf mutu untuk satu mata kuliah, prodi, dan Semester milik satu dosen. |
| Kelas paralel | parallel sections | Kelas dengan dosen, mata kuliah, prodi, dan Semester yang sama. Semuanya memakai satu skema penilaian. |
| Komponen | grading component | Bagian nilai akhir yang berbobot, misalnya Tugas atau UTS. |
| Bobot | weight | Persentase satu komponen di nilai akhir. |
| Penilaian | assessment | Satu hal yang dinilai di dalam komponen, misalnya "Kuis 1". Sama di semua Kelas paralel, dan namanya tidak boleh kembar di satu skema. |
| Nilai | score | Angka 0 sampai 100 milik satu mahasiswa untuk satu penilaian. |
| Nilai kelompok | group score | Nilai yang diberikan ke satu kelompok dan berlaku untuk anggotanya. |
| Nilai khusus | override | Nilai seorang mahasiswa yang sengaja dibedakan dari nilai kelompoknya. |
| Grade | rubric grade | Sebutan rubrik untuk satu nilai, misalnya "Baik". |
| Huruf mutu | letter grade | Huruf untuk nilai akhir, misalnya "A". |
| Nilai akhir | final score | Jumlah nilai komponen yang sudah dikali bobotnya. |
| Terbit, Draf | published, unpublished | Apakah mahasiswa boleh melihat nilai sebuah penilaian. |
| Riwayat nilai | score changes | Catatan setiap perubahan nilai seorang mahasiswa. |

## Goals and non-goals

Goals:
- Mahasiswa hanya melihat nilainya sendiri, dan hanya yang sudah terbit.
- Dosen mengubah bobot tanpa bantuan developer, dan nilai akhir ikut terhitung ulang.
- Satu input nilai kelompok sampai ke semua anggota.
- Mengisi nilai satu Kelas secepat mengisi Excel.
- Setiap layar memenuhi WCAG 2.2 level AA.

Non-goals:
- Kuis online, absensi, dan pengiriman ke sistem akademik kampus.
- Penilaian yang hanya berlaku untuk sebagian Kelas paralel.

## User stories

1. As a dosen, I want mengatur komponen dan bobot per prodi, so that sesuai aturan masing-masing.
2. As a dosen, I want dicegah menyimpan bobot yang tidak 100%, so that nilai akhir tidak salah.
3. As a dosen, I want melihat berapa mahasiswa yang terdampak sebelum mengubah bobot, so that tidak ada kejutan.
4. As a dosen, I want mengatur batas grade rubrik, so that sesuai kebijakan saya.
5. As a dosen, I want mengatur batas dan nama huruf mutu, so that sesuai aturan kampus.
6. As a dosen, I want mengetik nilai di tabel dengan keyboard, so that cepat.
7. As a dosen, I want grade dan kriterianya muncul saat angka diketik, so that saya tahu artinya.
8. As a dosen, I want nilai tersimpan otomatis dan tahu kalau gagal, so that tidak ada yang hilang.
9. As a dosen, I want mengisi nilai kelompok sekali, so that semua anggota mendapatkannya.
10. As a dosen, I want membedakan nilai satu anggota, so that yang tidak ikut bekerja dinilai adil.
11. As a dosen, I want mengembalikan nilai khusus ke nilai kelompok, so that perubahan bisa dibatalkan.
12. As a dosen, I want membuka jawaban di samping kolom nilai, so that bisa membaca sambil menilai.
13. As a dosen, I want mengisi 0 untuk semua yang kosong sekaligus, so that yang tidak mengumpulkan cepat selesai.
14. As a dosen, I want melihat rincian satu mahasiswa di panel kanan, so that tahu asal nilai akhirnya.
15. As a dosen, I want menerbitkan atau menarik nilai per penilaian, so that mahasiswa melihatnya saat sudah siap.
16. As a dosen, I want melihat riwayat perubahan nilai, so that bisa menjawab protes.
17. As a dosen, I want mengekspor nilai ke Excel, so that bisa diserahkan ke kampus.
18. As a mahasiswa, I want melihat nilai, bobot, dan grade saya, so that tahu posisi saya.
19. As a mahasiswa, I want tahu komponen yang belum dinilai, so that tidak salah paham dengan nilai sementara.
20. As a mahasiswa, I want nilai saya tidak terlihat teman, so that privasi saya terjaga.
21. As a dosen, I want menambahkan tugas ke Nilai dan melihat tugas mana yang belum, so that tidak ada tugas yang lupa dinilai.
22. As a dosen, I want jawaban terkunci setelah deadline begitu dinilai, so that yang saya nilai tidak berubah diam-diam.
23. As a dosen, I want tahu jawaban mana yang diganti setelah dinilai, so that bisa memeriksanya lagi.
24. As a dosen, I want kembali ke tempat semula setelah membuka satu jawaban, so that tidak mencari lagi di Kelas yang panjang.
25. As a mahasiswa, I want tahu kalau saya sudah dipindah ke kelompok lain sebelum mengumpulkan, so that tidak salah mengirim.

## Implementation decisions

**Skema penilaian dipakai bersama oleh Kelas paralel.** *Kenapa:* Kelas paralel harus dinilai sama, dan perubahan di Semester baru tidak boleh mengubah nilai Semester lama.

| Bersama untuk semua Kelas paralel | Milik setiap Kelas |
|---|---|
| Komponen dan bobot | Nilai, nilai kelompok, dan nilai khusus |
| Daftar penilaian, dan rubrik menyala atau tidak | Tugas yang terhubung ke sebuah penilaian |
| Batas grade dan batas huruf mutu | Riwayat nilai |
| Publikasi | |

Pemilik memilih daftar penilaian dan publikasi bersama (2026-12-31). Akibatnya diterima:

- Penilaian yang ditambahkan dari satu Kelas langsung muncul di semua Kelas paralel.
- Kelas yang tidak memakai satu penilaian tetap "Belum lengkap" sampai nilainya diisi. Belum ada pengecualian per Kelas.
- Menerbitkan berlaku untuk semua Kelas paralel sekaligus. Di Kelas yang belum selesai dinilai, nilai yang diketik sesudahnya langsung terlihat mahasiswa.

**Skema harus disimpan sekali sebelum nilai bisa diisi.** Formulirnya sudah terisi usulan: Tugas 25%, Kuis 15%, Keaktifan 10%, UTS 20%, UAS 30%; huruf mutu A mulai 80, B 70, C 60, D 50, dan E 0. *Kenapa:* dosen belum memberi bobot aslinya, jadi angka usulan tidak boleh terpakai tanpa ia sadari.

**Aturan skema.** Paling sedikit satu komponen. Bobot lebih besar dari 0 dengan paling banyak 2 desimal, dan jumlahnya tepat 100%; selain itu ditolak browser dan server. Nama komponen tidak boleh kembar. Komponen yang masih berisi penilaian tidak bisa dihapus. Huruf mutu bisa ditambah, dihapus, dan diganti namanya; batasnya menurun dan yang terakhir selalu 0. Skema yang sudah diubah dari perangkat lain tidak ditimpa: dosen diminta memuat ulang.

**Angka.** Nilai 0 sampai 100 dengan paling banyak 2 desimal, dan menerima koma maupun titik. Nilai, bobot, dan batas disimpan, dikirim, dan dihitung sebagai bilangan bulat per seratus, supaya tidak ada selisih pembulatan komputer. Di layar, nol di belakang koma tidak ditulis: 82, 83,5, dan 80,78.

**Rumus.**

```
nilai komponen  = rata-rata semua penilaian di dalamnya
nilai akhir     = jumlah (nilai komponen x bobot), dibulatkan sekali ke 2 desimal, 5 ke atas
huruf mutu      = dari nilai akhir yang sudah dibulatkan
total sementara = rumus nilai akhir, hanya untuk komponen yang sudah lengkap,
                  ditulis bersama jumlah bobot komponen itu
```

Nilai komponen dibulatkan hanya untuk ditampilkan, tidak untuk dihitung. Contoh yang harus cocok: Tugas 82 dan 85 (25%), Kuis 78 dan 90 (15%), Keaktifan 88 (10%), UTS 74 (20%), UAS 79 (30%) menghasilkan 80,775 dan ditampilkan 80,78. Tanpa UAS, total sementaranya 57,08 dari 70 poin.

**Nilai kosong bukan 0.** Satu penilaian yang kosong, atau komponen tanpa penilaian, membuat nilai akhir "Belum lengkap" dan tanpa huruf mutu. Tombol "Isi 0 untuk yang kosong" bekerja per penilaian untuk Kelas yang sedang dibuka, menyebut jumlah mahasiswanya, dan tidak pernah menimpa nilai yang ada.

**Rubrik** dinyalakan per penilaian. Awalnya menyala untuk penilaian yang dibuat dari tugas, dan mati untuk yang lain. Yang disimpan adalah batas bawah setiap grade, jadi tidak ada celah. Batasnya berlaku untuk satu skema dan harus naik berurutan. Nilai awal dan kriterianya:

| Grade | Mulai dari | Kriteria |
|---|---|---|
| Sangat kurang | 0 | Tidak teratur dan tidak menyelesaikan permasalahan. |
| Kurang | 20 | Teratur, namun kurang menyelesaikan permasalahan. |
| Cukup | 41 | Sistematis dan menyelesaikan masalah, namun kurang dapat diimplementasikan. |
| Baik | 61 | Sistematis, menyelesaikan masalah, dan dapat diimplementasikan, namun kurang inovatif. |
| Sangat baik | 81 | Sistematis, menyelesaikan masalah, dapat diimplementasikan, dan inovatif. |

Jadi 40,5 adalah "Kurang". Arahnya hanya dari angka ke grade; memilih grade tidak pernah mengisi angka. Nama grade dan kriterianya tetap, dan hanya batasnya yang bisa diubah dosen (pemilik, 2026-12-31).

**Tugas masuk ke Nilai atas perintah dosen, tidak otomatis.** Dari halaman tugas atau halaman Nilai, dosen menghubungkan tugas ke penilaian yang sudah ada atau membuat penilaian baru di komponen pilihannya. Satu tugas terhubung ke paling banyak satu penilaian, dan satu penilaian ke paling banyak satu tugas di setiap Kelas. Tugas "Esai" di dua Kelas paralel masing-masing terhubung ke penilaian "Esai" yang sama. Tugas yang belum terhubung diberi tanda di layar dosen. *Kenapa:* tidak setiap tugas dinilai, dan tugas dibuat per Kelas sedangkan penilaiannya bersama. Penilaian tanpa tugas, misalnya UTS, diisi langsung.

Hubungan dengan tugas kelompok tidak bisa dibuat, dilepas, atau diganti selama Kelas itu sudah punya nilai untuk penilaian tersebut. *Kenapa:* nilai perorangan akan berubah arti menjadi nilai khusus, dan nilai kelompok kehilangan kelompoknya.

**Nilai kelompok** disimpan pada kelompok. Nilai anggota adalah nilai khususnya jika ada, selain itu nilai kelompoknya. *Kenapa:* mengubah nilai kelompok langsung sampai ke semua anggota tanpa menimpa nilai khusus.

- Mengetik di sel satu anggota mengubah nilai seluruh kelompoknya. Setelah dosen menekan "Bedakan nilai" untuk seorang anggota, selnya hanya mengubah nilai khususnya, dan sel itu bertanda. "Kembalikan ke nilai kelompok" menghapus nilai khusus itu, dan mengosongkan selnya berarti sama.
- Mahasiswa tanpa kelompok bisa diberi nilai langsung.
- Anggota yang dipindah mengikuti nilai kelompok barunya, kecuali ia punya nilai khusus. Yang dikeluarkan dari kelompok nilainya menjadi kosong. Dosen diberi peringatan lebih dulu, dan perubahannya masuk riwayat.
- "Isi 0" memberi 0 ke kelompok yang belum dinilai, dan ke mahasiswa tanpa kelompok yang masih kosong.

**Publikasi** berlaku per penilaian dan bisa ditarik. Dialognya menyebut Kelas yang terkena dan jumlah nilai yang masih kosong di setiap Kelas; menerbitkan tetap boleh. Koreksi setelah terbit langsung terlihat.

**Yang dikirim ke mahasiswa.** Server hanya mengirim nilai milik mahasiswa itu yang sudah terbit.

| Keadaan | Yang dilihat mahasiswa |
|---|---|
| Penilaian belum terbit | Namanya dan "Belum terbit", tanpa petunjuk apakah nilainya sudah diisi |
| Sudah terbit, nilainya kosong | "Belum dinilai" |
| Sudah terbit dan terisi | Nilainya, dan grade kalau rubriknya menyala |
| Semua penilaian satu komponen terbit dan terisi | Nilai komponen |
| Semua komponen begitu | Nilai akhir dan huruf mutu |
| Belum semua | "Belum lengkap" dan total sementara dari komponen yang sudah lengkap |

Layar mahasiswa tidak menyebut bahwa sebuah nilai adalah nilai kelompok atau nilai khusus. Ia melihat bobot begitu skema disimpan, dan sebelum itu melihat bahwa penilaian belum diatur.

**Perubahan yang memengaruhi nilai akhir** menampilkan dulu jumlah mahasiswa di semua Kelas paralel yang nilai akhir atau hurufnya berubah: mengubah bobot, komponen, atau batas huruf mutu, dan memindahkan penilaian ke komponen lain. Menambah penilaian menyebut jumlah mahasiswa yang nilai akhirnya kembali "Belum lengkap", tetapi tidak dicegah. Hitungan ini dibuat di browser.

**Menghapus.**

- **Penilaian** hanya bisa dihapus saat Draf, dan hilang dari semua Kelas paralel. Dialognya menyebut jumlah nilai yang hilang di setiap Kelas, termasuk riwayatnya. Kalau jumlahnya sudah berubah sejak dialog dibuka, tidak ada yang dihapus.
- **Tugas** tidak bisa dihapus, dan jenisnya tidak bisa diubah, selama Kelasnya punya nilai untuk tugas itu. Tanpa nilai, tugas bisa dihapus dan penilaiannya tetap ada.
- **Kelompok** yang sudah dinilai tidak bisa dihapus.

**Jawaban setelah dinilai.** Aturan ini melengkapi "sampai dinilai" di spec materi dan tugas:

```
sebelum deadline                          -> tetap bisa dikirim dan diganti
lewat deadline, masih buka, sudah dinilai -> terkunci, juga untuk yang belum mengumpulkan dan diberi 0
nilainya dikosongkan lagi                 -> kembali ke aturan terlambat
```

"Dinilai" berarti ada nilai untuk jawaban itu: nilai kelompok untuk tugas kelompok, dan nilai mahasiswa untuk tugas individu, terbit atau belum. Jawaban yang dikirim setelah nilainya terakhir diubah bertanda "Diganti setelah dinilai" di layar dosen. Tanda itu dihitung setiap kali dibaca, tidak disimpan. Menyimpan ulang angka yang sama di layar membaca jawaban menghapus tandanya, tanpa catatan baru di riwayat.

**Riwayat** dicatat per mahasiswa: nilai lama, nilai baru, waktu, pengubah, dan sebabnya (diketik, nilai kelompok, kembali ke nilai kelompok, pindah kelompok, atau isi 0). Satu perubahan nilai kelompok menulis satu catatan untuk setiap anggota yang nilainya berubah. *Kenapa:* riwayat seorang mahasiswa tetap benar walaupun ia sudah pindah kelompok. Riwayat ditulis bersama perubahannya sebagai satu kesatuan, hanya terlihat oleh dosen, dan aplikasi tidak punya cara mengubahnya.

**Tabel nilai** menyimpan per sel saat sel ditinggalkan. Enter dan panah atas-bawah berpindah baris, dan Tab berpindah kolom. Sel yang gagal tersimpan tetap menampilkan angkanya dengan tanda gagal dan bisa dicoba lagi, dan meninggalkan halaman dengan sel seperti itu meminta konfirmasi. Kalau nilai yang sama diubah dari dua perangkat, yang terakhir berlaku dan keduanya ada di riwayat. Perhitungan nilai akhir untuk satu Kelas dilakukan di browser dari data mentah, dengan modul rumus yang sama seperti di server. *Kenapa:* batas CPU 10 ms. Di HP, dosen mengisi satu penilaian per layar.

**Membaca jawaban sambil menilai.** PDF terbuka di panel kerja dengan kolom nilai di panel kanan, dan ada tombol ke mahasiswa atau kelompok berikutnya. PPT dan Word diunduh, sedangkan YouTube dibuka di tab baru. Kembali ke daftar pengumpulan mendarat di baris yang tadi dibuka. Penampil PDF biasa mendapat tautan kembali ke asalnya.

**Mahasiswa yang dikeluarkan** tetap punya nilai tersimpan. Ia tersembunyi dari tabel dan export, bisa ditampilkan lewat saringan, dan nilainya hanya bisa dilihat. Mahasiswa yang pindah ke Kelas paralel lain tidak membawa nilainya.

**Export Excel** dibuat di browser untuk satu Kelas: NIM, nama, setiap penilaian, nilai komponen, nilai akhir, dan huruf mutu, termasuk yang belum terbit. Nilai ditulis sebagai angka, dan yang kosong tetap kosong. Teks yang diawali tanda rumus ditulis sebagai teks biasa. Bahasanya mengikuti bahasa layar.

**CPU diukur di Cloudflare asli** setelah tabel nilai dan halaman nilai mahasiswa jadi. Aturan lolos (pemilik, 2026-12-31): untuk membuka tabel nilai (100 mahasiswa, 12 penilaian), menyimpan satu nilai, dan membuka nilai sendiri, masing-masing 100 request, semua dijawab benar, tidak ada yang dihentikan Cloudflare, minimal 95 tercatat, dan paling banyak 2 yang tercatat di atas 8 ms. Kalau tidak lolos, run berhenti dan pemilik memutuskan.

**Sisa run sebelumnya** yang ikut dikerjakan, dari daftar temuan walk materi dan tugas: semua kecuali penghapusan `ws` dari `overrides`. Per 2026-12-31, `miniflare` terbaru masih memakai `ws` 8.23.1 yang rentan.

Hak akses, bentuk error, bahasa, tampilan, dan WCAG mengikuti spec fondasi.

## Testing decisions

- **API dengan D1 lokal (utama).** Menangkap nilai yang belum terbit di jawaban API, nilai mahasiswa lain, bobot yang bukan 100%, nilai khusus yang tertimpa, dan riwayat yang tidak lengkap. Tidak menangkap pemakaian CPU.
- **Modul rumus nilai secara terpisah.** Tabel kasus untuk bobot, pembulatan, nilai kosong, dan setiap batas grade (19,99; 20; 40,5; 41; 60,99; 61; 80,99; 81). Tidak menangkap angka benar yang salah ditampilkan.
- **Browser, hanya alur penting.** Mengisi satu kolom hanya dengan keyboard, menerbitkan, lalu mahasiswa melihatnya. Tidak menangkap perilaku HP asli. Jumlah test barunya dibatasi, karena job WebKit sudah pernah 22 menit dari batas 30 menit.
- **Cloudflare asli** hanya untuk mengukur CPU.

## Success criteria

- Jawaban API untuk mahasiswa tidak pernah memuat nilai mahasiswa lain, nilai yang belum terbit, atau petunjuk bahwa nilai itu sudah diisi. Satu-satunya pengecualian yang diterima adalah jawaban tugas yang terkunci karena sudah dinilai.
- Mengubah bobot satu skema menghitung ulang nilai akhir semua Kelas paralelnya, dan tidak mengubah skema lain.
- Satu input nilai kelompok sampai ke semua anggota kecuali yang punya nilai khusus.
- Dosen bisa mengisi satu kolom untuk 40 mahasiswa tanpa menyentuh mouse.
- Angka di layar mahasiswa, layar dosen, dan Excel sama persis.
- Setiap perubahan nilai seorang mahasiswa, dari jalur mana pun, ada di riwayatnya.
- Pengukuran CPU lolos menurut aturan di atas.
- Pemeriksaan WCAG otomatis menghasilkan 0 pelanggaran di layar baru.

## Out of scope

Kuis online, absensi, integrasi sistem akademik, grafik sebaran nilai, notifikasi, urutan penilaian yang bisa diatur, pengecualian penilaian per Kelas, dan penyalinan skema ke Semester baru.

## Further notes

- Menunggu dosen, tidak menghambat: bobot tiap prodi, posisi nilai kelompok, batas huruf mutu, dan format rekap kampus. Semuanya bisa diatur dosen di aplikasi, kecuali format rekap.
- **Mahasiswa hanya melihat nilainya sendiri: diputuskan pemilik, 2026-12-30** ("ya, tetap nilai sendiri saja, demi privasi mahasiswa"). Aturan ini berbeda dari bunyi permintaan awal, dan dosen belum mengonfirmasinya, jadi tetap perlu diberitahukan ke dosen. Tidak menghambat run ini.
- Untuk spec notifikasi dan arsip: waktu terbit ada pada penilaian, dan koreksi nilai ada di riwayat per mahasiswa.

## Catatan hasil

Ditulis 2027-01-01, saat run `lms-nilai` ditutup. Bagian di atas adalah rencana; bagian ini mencatat apa yang benar-benar dibuat.

**Yang selesai.** Semua user story punya implementasi di `feat/lms-nilai`, lewat 19 tiket. Semua kode berjalan di lingkungan lokal. Versi sampai tabel nilai dan halaman nilai mahasiswa pernah di-deploy ke lingkungan uji. Produksi belum di-deploy.

**Status success criteria:**

| Kriteria | Status per 2027-01-01 |
|---|---|
| Jawaban API untuk mahasiswa tidak memuat nilai orang lain, nilai yang belum terbit, atau petunjuknya | Terbukti di test API dan di browser. Kodenya juga dibaca pemeriksa kedua |
| Mengubah bobot menghitung ulang semua Kelas paralel, dan tidak mengubah skema lain | Terbukti di test dan di browser dengan dua Kelas paralel |
| Satu input nilai kelompok sampai ke semua anggota kecuali yang punya nilai khusus | Terbukti di test dan di browser |
| Mengisi satu kolom untuk 40 mahasiswa tanpa mouse | Terbukti di browser. Dengan 100 mahasiswa dan 12 penilaian, pindah baris paling lama 144 ms |
| Angka di layar mahasiswa, layar dosen, dan Excel sama persis | Terbukti di test. Di browser, angka di layar mahasiswa dan di file Excel masing-masing dicocokkan dengan tabel dosen. **File-nya belum pernah dibuka di Excel atau LibreOffice** |
| Setiap perubahan nilai ada di riwayatnya | Terbukti di test untuk semua jalur: catatan terakhir selalu sama dengan nilai yang berlaku |
| Pengukuran CPU lolos | Terpenuhi. Dari 300 permintaan, 297 tercatat dan tidak ada yang di atas 8 ms; p99 6,95 sampai 7,45 ms. Waktu 3 permintaan lainnya tidak tercatat oleh Cloudflare. Rinciannya di `docs/cpu-gate.md` |
| WCAG otomatis 0 pelanggaran di layar baru | Terbukti di mode terang dan gelap |

**Yang berbeda dari rencana:**

- **Menyalin kelompok** ke tugas yang sudah punya nilai di Kelas itu ditolak. Kalau tidak, nilai perorangan yang sudah ada diam-diam berubah menjadi nilai khusus. Ditemukan saat pemeriksaan dan disetujui pemilik pada 2027-01-01.
- **Tautan tugas ke penilaian** bisa diganti dan dilepas dari halaman tugas.
- **Melepas atau mengganti tautan tugas individu yang sudah dinilai** membuat jawaban yang terlambat atau belum ada bisa dikumpulkan lagi. Kalau diganti, kuncinya kembali setelah jawaban itu dinilai di penilaian yang baru. Jawaban yang masuk tepat waktu tetap terkunci. Kedua dialognya menyebutkan hal itu.
- **Memasukkan mahasiswa yang sudah punya nilai sendiri ke kelompok** yang belum dinilai membuat nilainya menjadi nilai khusus. Dosen diberi peringatan lebih dulu.
- **Komponen dengan satu penilaian** tampil satu baris di layar mahasiswa, tanpa nama penilaiannya. Nama penilaian muncul kalau ada lebih dari satu.

**Diketahui dan diterima:**

- Jarak ke batas CPU kurang dari 1 ms, jadi query tambahan di tabel nilai, simpan nilai, atau halaman nilai mahasiswa perlu diukur lagi.
- Angka yang belum sah, misalnya 101, tidak tersimpan dan tidak ikut diekspor. Yang diekspor adalah nilai terakhir yang tersimpan. Angka seperti itu juga hilang kalau selnya tidak lagi tampil, misalnya karena tab, pencarian, atau penilaian diganti, atau lebar layar melewati 768 px.
- Hitungan dampak perubahan skema memakai nilai yang sudah tersimpan, tanpa angka yang masih dalam proses simpan.
- Nilai kelompok yang sedang diketik saat anggotanya dipindah, dan jawaban yang diganti saat dosen sedang membacanya, baru terlihat setelah halaman dimuat ulang.
- Belum dicoba: Safari di iPhone, HP asli, dan pembaca layar.
