# Garmin Connect MCP Server (`garmin-connect-mcp`)

Model Context Protocol (MCP) server mandiri untuk **Garmin Connect Personal API** (OpenAPI 3.0.1). Server ini mengekspos data biometrik, tahapan tidur (*sleep hypnogram*), *overnight* HRV, *Body Battery*, *Fitness Age*, *Pulse Ox (SpO2)*, telemetri biner FIT per detik, serta analitik *running science* tingkat lanjut langsung ke model kecerdasan buatan (LLM).

Dibangun khusus untuk mendampingi server [`intervals-icu-mcp`](https://github.com/hadidwirsty/intervals-icu-mcp) guna mewujudkan analisis *sports science* lari terpadu bagi atlet endurance dengan ekosistem jam tangan pintar Garmin.

---

## 🌟 Fitur Unggulan

1. **Sub-Integer VO2 Max Extraction (Pesan Global 140)**:
   - Mengekstrak estimasi VO2 Max presisi tinggi dengan 2 angka di belakang desimal langsung dari struktur biner FIT pesan global 140 field 7 (`vo2_max`, skala `(raw * 3.5) / 65536`), mendeteksi fluktuasi kebugaran kardiorespirasi halus yang biasanya dibulatkan oleh aplikasi Garmin Connect standar.
   - *Asal-Usul & Transparansi*: Pesan 140 tidak terdokumentasi di SDK publik; rumus skala `(raw * 3.5) / 65536` berasal dari pengetahuan komunitas yang tidak ditautkan ke sumber spesifik; tidak diverifikasi terhadap sumber independen.
2. **Head-to-Head Activity Comparison (`garmin_compare_activities`)**:
   - Membandingkan dua sesi lari secara menyeluruh: *pace delta*, *heart rate delta*, *cadence delta*, *elevation gain*, serta *Efficiency Factor* ($EF = \frac{\text{Kecepatan (m/menit)}}{\text{HR (bpm)}}$) untuk evaluasi progres periodisasi latihan yang obyektif.
3. **Automated Personal Records & Best Efforts (`garmin_get_personal_records`)**:
   - Memindai riwayat aktivitas lari dan mengidentifikasi rekor terbaik (Best Efforts) untuk jarak 1K, 5K, 10K, Half Marathon, Marathon, dan *Longest Run* dari ringkasan keseluruhan aktivitas (*top-level activity summary*) yang total jaraknya berada dalam toleransi GPS perlombaan.
   - *Batasan*: Algoritma mengevaluasi durasi total sesi lari penuh, bukan kalkulasi *rolling window* atau *split* di dalam aktivitas (misal: 5K tercepat di tengah lari 15K tidak dihitung sebagai rekor 5K). Paginasi otomatis menelusuri riwayat hingga batas `maxActivities` (default: 1000).
4. **Cardiac Drift / Aerobic Decoupling Analysis**:
   - Menghitung *Aerobic Decoupling* ($Speed:HR$) untuk mendeteksi kelelahan kardiovaskular laten atau kebutuhan hidrasi:
     - **Metode**: Secara default (`decouplingMethod: "splits"`), analisis dihitung cepat dari ringkasan split/lap per kilometer agar hemat latensi tanpa request ekstra. Bila diaktifkan (`decouplingMethod: "streams"` atau `"auto"`), sistem mengunduh data telemetri stream per-detik dari file FIT (mengecualikan sampel berhenti < 0.5 m/s dan HR kosong), dan pada mode `"auto"` beralih ke splits disertai `fallbackReason` bila FIT tidak tersedia.
     - **Rumus**:
       - *Efficiency Factor*: $EF = \frac{\text{Rata-rata Kecepatan (m/s)}}{\text{Rata-rata Denyut Jantung (bpm)}}$
       - *Decoupling %*: $\text{Decoupling} = \frac{EF_1 - EF_2}{EF_1} \times 100$ (nilai positif mengindikasikan penurunan efisiensi / cardiac drift pada paruh kedua).
     - **Ambang Konvensi Reliabilitas** (ditulis sebagai konvensi metodologis sports science Joe Friel / TrainingPeaks, bukan fakta mutlak):
       - `CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS = 0.5` m/s: sampel berhenti/jeda (< 0.5 m/s) dieksklusikan dari kalkulasi bergerak.
       - `CONVENTIONAL_MIN_MOVING_DURATION_SECONDS = 1200` detik (20 menit): durasi bergerak minimal agar respons drift kardiovaskular stabil.
       - `CONVENTIONAL_MAX_SPEED_CV = 0.15` (15%): koefisien variasi kecepatan maksimal untuk memvalidasi bahwa sesi lari bersifat *steady-state*.
       - `CONVENTIONAL_MAX_MISSING_HR_RATIO = 0.15` (15%): batas toleransi sampel data HR yang hilang dari total sampel bergerak.
       - `CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS = 15` detik: jika terdapat selisih waktu antar-sampel melebihi konvensi ini (misal karena *auto-pause* atau stopwatch dijeda), durasi jeda tersebut secara otomatis tidak dihitung sebagai waktu gerak (dibatasi ke 1 detik) agar tidak mendistorsi rasio efisiensi.
     - **Blok Reliabilitas & Keterbatasan**: Menyertakan blok `{ reliable: boolean, reasons: string[] }`. Lari yang terlalu pendek (< 20 menit), interval/fartlek (variasi pace tinggi > 15%), atau memiliki banyak *sensor dropout* akan ditandai `reliable: false` beserta alasan spesifiknya.
     - **Keterbatasan & Asumsi Fisiologis**: Model decoupling mengasumsikan lari pada intensitas aerobik stabil di medan datar. Kecepatan lari **tidak disesuaikan terhadap kemiringan** (*Grade-Adjusted Pace* / GAP tidak diterapkan), sehingga medan menanjak akan mendistorsi *Efficiency Factor*. Selain itu, faktor eksternal seperti suhu udara panas (*thermal drift*), dehidrasi (penurunan *stroke volume*), dan intensitas di atas ambang laktat dapat memicu lonjakan drift kardiovaskular terlepas dari kapasitas aerobik dasar pelari.
5. **Composite Wellness Snapshot**:
   - Tool `garmin_get_daily_wellness_snapshot` menggabungkan *Body Battery*, *Sleep Score & Stages*, *Overnight HRV*, *Daily Stress*, dan *Resting Heart Rate* untuk evaluasi kesiapan harian dalam 1 panggilan efisien.
6. **FIT Telemetry Ingestion & Adaptive Downsampling**:
   - Tool `garmin_get_activity_streams` mengunduh payload biner `.FIT` resmi dari Garmin (otomatis mendekompresi arsip ZIP *in-memory*), mem-parsing data stream per-detik (*heart rate*, *cadence* SPM, *Garmin Running Power*, *elevation*, *speed*, GPS) dengan kompresi adaptif (`1s`, `5s`, `10s`, `split`) untuk menghemat *context window* LLM.
7. **Automated Token Lifecycle**:
   - Pertukaran otomatis dari `GARMIN_PERSONAL_API_KEY` menjadi Bearer Token 24 jam dengan penyimpanan *cache* lokal dan pembaruan transparan (*5-minute refresh buffer*).
8. **Sandbox / Mock Fixture Mode**:
   - Mendukung pengujian dan simulasi data lokal tanpa memerlukan API key aktif (`GARMIN_SANDBOX=true`).

---

## 🛠️ Katalog 25 Tools MCP

> [!TIP]
> **Konvensi Parameter & Analisis Telemetri**:
> 1. **Fleksibilitas ID Aktivitas**: `activityId`, `activityIdA`, dan `activityIdB` menerima tipe angka maupun string numerik (contoh: `"24945473206"`). String non-numerik ditolak secara presisi di lapisan skema.
> 2. **Aturan Rentang Tanggal**: Semua tool berbasis rentang tanggal mewajibkan **tepat satu pasang** parameter: `startDate` & `endDate` (nama utama) atau `fromDate` & `toDate` (alias). Konflik nilai antar-pasang atau tanggal mulai yang mendahului tanggal akhir ditolak dengan pesan error yang jelas.
> 3. **Konvensi Tanggal Tidur & HRV**: Parameter `date` / `calendarDate` pada endpoint tidur dan HRV merepresentasikan **tanggal bangun pagi**, bukan tanggal mulai tidur malam (terverifikasi dari data live Garmin Connect).
> 4. **Analisis Jendela Waktu Aktivitas (`garmin_analyze_activity_window`)**:
>    - **Basis Waktu**: `startOffsetSeconds` dihitung relatif terhadap **elapsed time** awal aktivitas ($t=0$). Jika jendela melebihi durasi aktivitas, sistem menolak dengan pesan error eksplisit (bukan memotong data secara diam-diam).
>    - **Penanganan Celah Rekaman**: Celah rekaman antar-sampel ($\Delta t > 15$ detik, mis. *auto-pause*) dialokasikan ke field `unrecordedSeconds` (karena detak jantung tidak diketahui saat jeda) dan membatasi pembobotan waktu kecepatan gerak aktif.
>    - **Interpolasi Linear Jarak**: Batas jendela dan sub-segmen dihitung menggunakan interpolasi linear jarak kumulatif sehingga jumlah jarak seluruh segmen tepat setara dengan total jarak jendela (galat diskontinuitas tanpa interpolasi maksimal satu interval sampel $\le v \cdot \Delta t$).
>    - **Distribusi Zona HR Terbobot Waktu**: Waktu per zona dihitung berbobot $\Delta t$ dengan 6 bucket (Zona 0 "Di bawah Z1 / Rest" s.d. Zona 5). Invarian deterministik: total detik seluruh zona ditambah `unrecordedSeconds` selalu tepat sama dengan durasi jendela ($\sum \text{zona} + unrecordedSeconds \equiv \text{durationSeconds}$).
>    - **Pemilihan Profil Zona**: Memprioritaskan profil sport aktivitas (`RUNNING`), dengan fallback ke `DEFAULT`, profil kustom, atau profil standar 5 zona. Nama profil yang digunakan disertakan pada field `hrZoneProfileUsed`.

| Kategori | Nama Tool | Deskripsi & Parameter |
| :--- | :--- | :--- |
| **Kesiapan Komposit** | `garmin_get_daily_wellness_snapshot` | Snapshot kesiapan harian terpadu (`date`: YYYY-MM-DD). |
| **Tidur (Sleep)** | `garmin_get_sleep_details` | Rincian tahapan tidur & skor Firstbeat (`date`: YYYY-MM-DD). |
| | `garmin_get_sleep_summaries_range` | Tren tidur dalam rentang tanggal, batas OpenAPI 31 hari per request, otomatis dipecah (*chunked*) (`startDate`, `endDate`). |
| **Energi & Stres** | `garmin_get_body_battery` | Fluktuasi energi & *intraday chunks*, batas OpenAPI 31 hari per request, otomatis dipecah (*chunked*) (`startDate`, `endDate`, `chunks`). |
| | `garmin_get_stress_range` | Riwayat stres harian dalam rentang tanggal, batas OpenAPI 28 hari per request, otomatis dipecah (*chunked*) (`startDate`, `endDate`). |
| **HRV & Jantung** | `garmin_get_hrv_data` | Status HRV semalam, rMSSD, dan garis dasar 7-hari (`date`: YYYY-MM-DD). |
| | `garmin_get_hrv_range` | Riwayat status HRV multi-hari secara adaptif (`startDate`, `endDate`, atau alias `fromDate`, `toDate`). |
| | `garmin_get_daily_heart_rate_intraday` | Kurva detak jantung per-menit 24 jam (`date`: YYYY-MM-DD). |
| | `garmin_get_heart_rate_zones` | Ambang batas zona detak jantung jam (Z1 s.d. Z5). |
| **Kesehatan & Hidrasi** | `garmin_get_daily_summary` | Langkah kaki, kalori, resting HR harian (`date`: YYYY-MM-DD). |
| | `garmin_get_steps_range` | Riwayat langkah kaki dan jarak tempuh harian (meter), batas OpenAPI 28 hari per request, otomatis dipecah (*chunked*) (`startDate`, `endDate`). |
| | `garmin_get_hydration_range` | Riwayat konsumsi cairan, target hidrasi, dan keringat (mL), batas OpenAPI 31 hari per request, otomatis dipecah (*chunked*) (`startDate`, `endDate`). |
| | `garmin_get_daily_summaries_range` | Ringkasan metrik kesehatan harian pengguna (V2), batas OpenAPI 365 hari per request, otomatis dipecah (*chunked*), mode `compact` (default, tanpa field `uuid` agar hemat token) atau `full` (maks. 31 hari) (`startDate`, `endDate`, `mode`). |
| | `garmin_get_fitness_age` | Usia biologis, komponen BMI, resting HR (`date`: YYYY-MM-DD). |
| | `garmin_get_spo2_data` | Saturasi oksigen darah harian Pulse Ox (`date`: YYYY-MM-DD). |
| | `garmin_get_weight_data` | Riwayat berat badan dan tren BMI secara adaptif; untuk rentang multi-chunk, agregat ditandai eksplisit `aggregatesAvailable: false` (`startDate`, `endDate`). |
| | `garmin_get_user_profile` | Profil akun Garmin (nama tampilan, sistem pengukuran). |
| **Aktivitas & Telemetri** | `garmin_search_activities` | Pencarian riwayat aktivitas olahraga dengan filter tipe induk (`activityType`), subtipe anak (`activitySubType`), klasifikasi acara (`eventType`), favorit (`favorite`), pengecualian subtipe (`excludedActivitySubType`), field wajib terverifikasi OpenAPI (`requiredField`), rentang jarak ramah LLM (`minDistanceKm`, `maxDistanceKm`), durasi (`minDurationMinutes`, `maxDurationMinutes`), elevasi (`minElevationGainM`, `maxElevationGainM`), rentang tanggal (`startDate`, `endDate`, atau alias `fromDate`, `toDate`), pengurutan (`sortOrder`, `sortBy`), kata kunci (`search`), penyaringan aktivitas anak (`excludeChildren`), dan paginasi (`limit`, `start`). |
| | `garmin_get_wellness_activities_range` | Riwayat aktivitas kebugaran & relaksasi non-olahraga (jalan santai, breathwork, dsb.) secara adaptif (`startDate`, `endDate`, atau alias `fromDate`, `toDate`, `untilDate`). |
| | `garmin_get_activity_details` | Rincian splits kilometer, pace rata-rata, elevasi, dan **Cardiac Drift (Aerobic Decoupling)** (`activityId`, `decouplingMethod`: `splits`\|`streams`\|`auto`). |
| | `garmin_get_activity_workouts` | Detail interval latihan terprogram dalam aktivitas (`activityId`). |
| | `garmin_get_activity_streams` | **Unduh file FIT biner**, ekstrak telemetri per-detik dan **Sub-Integer VO2 Max** (belum terverifikasi terhadap FIT SDK resmi) (`activityId`, `sampling`: `1s`\|`5s`\|`10s`\|`split`). |
| **Running Science** | `garmin_compare_activities` | **Komparasi Head-to-Head** 2 sesi lari (pace delta, HR delta, EF, elevation) (`activityIdA`, `activityIdB`). |
| | `garmin_get_personal_records` | **Deteksi Rekor Pribadi (PRs)** untuk 1K, 5K, 10K, HM, FM, dan Longest Run dari ringkasan total aktivitas dengan paginasi riwayat otomatis (`maxActivities`, `limit`). |
| | `garmin_analyze_activity_window` | **Analisis Jendela Waktu Aktivitas** (Balke Test / segmentasi interval waktu terfokus) menghitung jarak, pace rata-rata, detak jantung (rata-rata, maks, waktu di zona Z1-Z5), kadens rata-rata, dan statistik per segmen secara deterministik di server (`activityId`, `startOffsetSeconds`, `durationSeconds`, `segments`). |

> [!NOTE]
> **Catatan Latensi & Chunking**: Permintaan dengan rentang tanggal panjang yang melebihi batas endpoint resmi Garmin (misal: *steps* > 28 hari, *sleep* > 31 hari, *stress* > 28 hari, *daily summaries* > 365 hari) secara otomatis dipecah menjadi $N$ request berurutan (*sequential requests*), sehingga total waktu respons akan meningkat proporsional terhadap jumlah pecahan rentang tersebut.

---

## 🚀 Panduan Instalasi & Konfigurasi

### 1. Build & Typecheck Proyek
```bash
pnpm install
pnpm run build
pnpm run typecheck
pnpm run typecheck:tests
```

### 2. Konfigurasi Lingkungan (`.env`)
```env
GARMIN_PERSONAL_API_KEY=your_actual_garmin_api_key_here
GARMIN_SANDBOX=false
```

### 3. Konfigurasi Antigravity / Claude Desktop (`mcp_config.json`)
```json
{
  "mcpServers": {
    "garmin-connect": {
      "command": "/ABSOLUTE/PATH/TO/NODE",
      "args": [
        "/ABSOLUTE/PATH/TO/garmin-mcp/dist/index.js"
      ],
      "env": {
        "GARMIN_PERSONAL_API_KEY": "your_actual_garmin_api_key_here"
      }
    }
  }
}
```

> [!NOTE]
> **Pemuatan Ulang Server MCP**: Bila ada penambahan atau pembaruan definisi tool, muat ulang server MCP dari pengaturan Antigravity (tombol reload/restart server di panel MCP). Mekanisme internal penyimpanan dan sinkronisasi cache skema oleh Antigravity belum diverifikasi secara independen.

---

## 🧪 Pengujian (Vitest & TDD)

### Tes Unit & Audit Cakupan Spesifikasi
```bash
pnpm test
```
Menjalankan seluruh suite unit test Vitest terisolasi (tanpa menyentuh kredensial asli):
- Audit kesesuaian 100% endpoint OpenAPI 3.0.1 Garmin Connect (`auditCoverage`).
- Verifikasi batas chunking eksak dari deskripsi OpenAPI (`RANGE_LIMITS`).
- Mode adaptif pencarian rentang penuh & biseksi HTTP 400.
- Ekstraksi biner FIT & Sub-Integer VO2 Max (message 140).
- Dekompresi ZIP in-memory & adaptive downsampling.
- Kalkulasi Cardiac Drift (Aerobic Decoupling) & Efficiency Factor (EF).
- Komparasi head-to-head aktivitas lari & algoritma Best Efforts (PRs).
- Analisis jendela waktu aktivitas deterministik (`garmin_analyze_activity_window`).
- Ketahanan dekompresi ZIP korup/terpotong & penolakan data telemetri sintetis palsu di live mode.
- Penanganan respons body kosong (200/204), error rate limiting HTTP 429, serta auto-refresh token.

### Tes Integrasi Live (Garmin Connect Asli)
```bash
pnpm test:live
```
Menjalankan pengujian langsung ke server resmi Garmin Connect menggunakan kredensial asli dari `.env`:
- Ekstraksi VO2 Max presisi tinggi dari aktivitas lari terbaru.
- Ekstraksi Best Efforts / Personal Records riil.
- Verifikasi rentang 31 hari & 32 hari `getSleepSummariesRange`.
- Verifikasi live untuk `getStepsRange`, `getHydrationRange`, `getDailySummariesV2`, dan `getWellnessActivitiesRange`.
- Verifikasi live analisis jendela aktivitas (`garmin_analyze_activity_window`) dengan paritas jarak 1%.

---

## 📄 Lisensi

Proyek ini dilisensikan di bawah lisensi MIT - lihat berkas [LICENSE](file:///Users/hadidwirsty/Project/garmin-mcp/LICENSE) untuk rincian lengkap.
