# Garmin Connect MCP Server (`garmin-connect-mcp`)

Model Context Protocol (MCP) server mandiri untuk **Garmin Connect Personal API** (OpenAPI 3.0.1). Server ini mengekspos data biometrik, tahapan tidur (*sleep hypnogram*), *overnight* HRV, *Body Battery*, *Fitness Age*, *Pulse Ox (SpO2)*, dan telemetri biner FIT per detik langsung ke model kecerdasan buatan (LLM).

Dibangun khusus untuk mendampingi server [`intervals-icu-mcp`](https://github.com/hadidwirsty/intervals-icu-mcp) guna mewujudkan analisis *sports science* lari terpadu bagi atlet Muhammad Hadid Wiransetyo (Garmin Forerunner 165).

---

## 🌟 Fitur Utama

1. **Composite Wellness Snapshot**:
   - Tool `garmin_get_daily_wellness_snapshot` menggabungkan *Body Battery*, *Sleep Score & Stages*, *Overnight HRV*, *Daily Stress*, dan *Resting Heart Rate* untuk evaluasi kesiapan harian dalam 1 panggilan efisien.
2. **FIT Telemetry Ingestion & Adaptive Downsampling**:
   - Tool `garmin_get_activity_streams` mengunduh payload biner `.FIT` resmi dari Garmin (otomatis mendekompresi arsip ZIP), mem-parsing data stream per-detik (*heart rate*, *cadence* SPM, *Garmin Running Power*, *elevation*, *speed*, GPS) dengan kompresi adaptif (`1s`, `5s`, `10s`, `split`) untuk menghemat *context window* LLM.
3. **Automated Token Lifecycle**:
   - Pertukaran otomatis dari `GARMIN_PERSONAL_API_KEY` menjadi Bearer Token 24 jam dengan penyimpanan *cache* lokal dan pembaruan transparan (*5-minute refresh buffer*).
4. **Cakupan 100% Seluruh Endpoint Personal API (18 Tools)**:
   - Mencakup profil pengguna, kebugaran biologis (*Fitness Age*), kurva detak jantung 24 jam (*intraday*), saturasi oksigen (*SpO2*), riwayat tren tidur mingguan, serta rentang berat badan/BMI.
5. **Sandbox / Mock Fixture Mode**:
   - Mendukung pengujian dan simulasi data lokal tanpa memerlukan API key aktif (`GARMIN_SANDBOX=true`).

---

## 🛠️ Katalog 18 Tools MCP

| Kategori | Nama Tool | Deskripsi & Parameter |
| :--- | :--- | :--- |
| **Kesiapan Komposit** | `garmin_get_daily_wellness_snapshot` | Snapshot kesiapan harian terpadu (`date`: YYYY-MM-DD). |
| **Tidur (Sleep)** | `garmin_get_sleep_details` | Rincian tahapan tidur & skor Firstbeat (`date`: YYYY-MM-DD). |
| | `garmin_get_sleep_summaries_range` | Tren tidur dalam rentang tanggal (`startDate`, `endDate`). |
| **Energi & Stres** | `garmin_get_body_battery` | Fluktuasi energi & *intraday chunks* (`startDate`, `endDate`, `chunks`). |
| | `garmin_get_stress_range` | Riwayat stres harian dalam rentang tanggal (`startDate`, `endDate`). |
| **HRV & Jantung** | `garmin_get_hrv_data` | Status HRV semalam, rMSSD, dan garis dasar 7-hari (`date`: YYYY-MM-DD). |
| | `garmin_get_hrv_range` | Riwayat status HRV multi-hari (`fromDate`, `toDate`). |
| | `garmin_get_daily_heart_rate_intraday` | Kurva detak jantung per-menit 24 jam (`date`: YYYY-MM-DD). |
| | `garmin_get_heart_rate_zones` | Ambang batas zona detak jantung jam (Z1 s.d. Z5). |
| **Kesehatan Dasar** | `garmin_get_daily_summary` | Langkah kaki, kalori, resting HR harian (`date`: YYYY-MM-DD). |
| | `garmin_get_fitness_age` | Usia biologis, komponen BMI, resting HR (`date`: YYYY-MM-DD). |
| | `garmin_get_spo2_data` | Saturasi oksigen darah harian Pulse Ox (`date`: YYYY-MM-DD). |
| | `garmin_get_weight_data` | Riwayat berat badan dan tren BMI (`startDate`, `endDate`). |
| | `garmin_get_user_profile` | Profil akun Garmin (nama tampilan, sistem pengukuran). |
| **Aktivitas & Telemetri** | `garmin_search_activities` | Pencarian riwayat lari (`activityType`, `startDate`, `endDate`, `limit`, `start`). |
| | `garmin_get_activity_details` | Rincian splits kilometer, pace rata-rata, elevasi (`activityId`). |
| | `garmin_get_activity_workouts` | Detail interval latihan terprogram dalam aktivitas (`activityId`). |
| | `garmin_get_activity_streams` | **Unduh file FIT biner**, ekstrak telemetri per-detik ter-downsample (`activityId`, `sampling`: `1s`\|`5s`\|`10s`\|`split`). |

---

## 🚀 Panduan Instalasi & Konfigurasi

### 1. Build Proyek
```bash
pnpm install
pnpm run build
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
      "command": "/Users/hadidwirsty/.nvm/versions/node/v22.18.0/bin/node",
      "args": [
        "/Users/hadidwirsty/Project/garmin-mcp/dist/index.js"
      ],
      "env": {
        "GARMIN_PERSONAL_API_KEY": "your_actual_garmin_api_key_here"
      }
    }
  }
}
```

---

## 🧪 Pengujian (Vitest & TDD)

```bash
pnpm test
```
Semua 20 unit tests lulus (100% pass rate) menguji parsing FIT, dekompresi ZIP, downsampler, auto-refresh token, dan tools MCP.
