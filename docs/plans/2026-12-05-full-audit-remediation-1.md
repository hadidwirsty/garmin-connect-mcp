# Rencana Implementasi: Remediasi Penuh Audit `garmin-mcp`

- **Tanggal:** 2026-12-05
- **Repositori:** `garmin-connect-mcp` (`v0.2.0`, branch `main`)
- **Sumber Audit:** Audit Multi-Axis (`code-review-and-quality`, `scaffold-security-review`, `scaffold-deps-audit`, `technical-constitution`)
- **Cakupan:** Full Remediation — seluruh temuan Critical, High/Required, Medium, penguatan test suite, pemecahan monolit `src/fit/analytics.ts`, keamanan dependensi Batch 1, dan sinkronisasi dokumentasi.
- **Perintah Proyek Terkonfirmasi (`package.json`):**
  - Build: `pnpm run build` (`tsc`)
  - Unit Test: `pnpm test` (`vitest run`)
  - Focused Test: `pnpm test tests/<file>.test.ts`
  - Audit Dependensi: `pnpm audit`
- **Batasan Keamanan Mutlak:**
  - Jangan pernah membaca, membuka, atau mencetak isi `.env` maupun `.garmin-token-cache.json`.
  - Jangan melakukan operasi Git destruktif (`git reset --hard`, `git restore`, `git clean`) atau `git commit`/`git push` tanpa persetujuan eksplisit.

---

## Ringkasan Fase & Urutan Dependensi

1. **Fase 1 (Prasyarat & Konfigurasi):** Upgrade dependensi keamanan Batch 1, penambahan `typecheck`, kebersihan repo, validasi URL & proteksi file cache token (`0o600`).
2. **Fase 2 (Kontrak Boundary, Auth & HTTP Client):** Validasi tanggal/input ketat + `encodeURIComponent`, hardening `GarminAuthManager` (timeout + single-flight), hardening `GarminHttpClient` (size cap + `emptyValue` + sanitasi error), dan perbaikan `range.ts`.
3. **Fase 3 (Parser Biner FIT & Dekomposisi Analytics):** Perbaikan kritis `FitTelemetryParser` (FIT/ZIP), ekstraksi `formatters.ts` (fix `"04:60 /km"`), dan pemecahan `src/fit/analytics.ts` (1.192 baris).
4. **Fase 4 (Tool Handlers, Test Suite & Dokumentasi):** Perbaikan `wellness.ts`, `activities.ts`, `streams.ts`, tipe `garmin-api.ts`, penguatan test suite tanpa `_registeredTools`, dan sinkronisasi penuh `.agents/rules/project-context.md` & `README.md`.

---

## Fase 1: Keamanan Dependensi, Hygiene Build & Proteksi Konfigurasi

### [x] Dependensi keamanan Batch 1 diperbarui tanpa kerentanan transitif dan script `typecheck` tersedia
- **Area kode:** `package.json`, `pnpm-lock.yaml`, `tsconfig.test.json` *(usulan baru)*, pembersihan lokal `src/.DS_Store` *(hanya dengan konfirmasi hapus file untracked jika masih ada)*.
- **Dependensi:** Tidak ada (prasyarat paling awal agar audit CVE hijau sebelum perubahan kode lain).
- **Detail perubahan:**
  - Minta persetujuan eksplisit sebelum memodifikasi manifest/lockfile.
  - Evaluasi pembaruan `@modelcontextprotocol/sdk` (`1.30.0` → `1.32.2`) atau resolusi lockfile untuk menutup seluruh 10 CVE transitif (`cross-spawn >=7.1.0`, `hono >=4.13.16`, `@hono/node-server >=2.1.6`).
  - Tambahkan script `"typecheck": "tsc --noEmit"` dan `"typecheck:tests": "tsc -p tsconfig.test.json --noEmit"` di `package.json` (`tsconfig.test.json` meng-extend `tsconfig.json` dan menyertakan `tests/**/*.ts`).
  - Catat major bumps (`vitest` 5.x, `typescript` 7.x, `@types/node` 26.x) sebagai Batch 2/3 terpisah di luar cakupan batch ini (pertahankan `@types/node` di jalur 22.x sesuai Node LTS).
- **Verifikasi:**
  - `pnpm audit` melaporkan `0 critical` dan `0 high` (target 0 vulnerabilities).
  - `pnpm run build && pnpm run typecheck && pnpm test` seluruhnya lulus (11 file test, ≥128 tests).
- **Asumsi atau prasyarat yang belum terverifikasi:** Apakah `@modelcontextprotocol/sdk@1.32.2` otomatis menarik `cross-spawn >=7.1.0`, `hono >=4.13.16`, dan `@hono/node-server >=2.1.6` tanpa `pnpm.overrides`? Cara memeriksa: cek `pnpm why cross-spawn hono @hono/node-server` dan jalankan `pnpm audit` segera setelah update lockfile.

### [x] Konfigurasi endpoint memvalidasi HTTPS dan `FileCacheStorage` menegakkan izin `0o600`, penulisan atomik, serta validasi path `.json` non-symlink
- **Area kode:** `src/config.ts`, `src/client/auth.ts`, `tests/auth.test.ts`.
- **Dependensi:** Tugas 1.
- **Detail perubahan:**
  - Di `src/config.ts` (`loadGarminConfig`): validasi `GARMIN_API_BASE_URL` dan `GARMIN_TOKEN_ENDPOINT` wajib memakai protokol `https:` (tolak `http:` atau protokol lain dengan pesan informatif; izinkan override hanya bila `NODE_ENV === "test"` jika dibutuhkan test unit).
  - Di `src/client/auth.ts` (`FileCacheStorage`):
    - Tolak path yang tidak berakhiran `.json` atau berupa symlink (`fs.lstatSync().isSymbolicLink()`) sebelum baca/tulis/hapus (`unlinkSync`).
    - Tulis file cache secara atomik (tulis ke file temp di direktori yang sama dengan `{ encoding: "utf-8", mode: 0o600 }`, lalu `fs.renameSync` + `fs.chmodSync(..., 0o600)`).
- **Verifikasi:**
  - **RED:** Tambahkan test di `tests/auth.test.ts` yang memverifikasi `FileCacheStorage.write()` menghasilkan file mode `0o600`, menolak path non-`.json` / symlink, dan `loadGarminConfig()` menolak `http://` baseUrl → jalankan `pnpm test tests/auth.test.ts` dan pastikan gagal.
  - **GREEN:** Terapkan perbaikan di `src/config.ts` & `src/client/auth.ts` → `pnpm test tests/auth.test.ts` lulus.
  - Cek izin file lokal: pastikan test memverifikasi `(fs.statSync(file).mode & 0o777) === 0o600`.
- **Asumsi atau prasyarat yang belum terverifikasi:** Apakah ada test existing di `tests/` yang memakai `http://localhost` atau URL mock non-HTTPS lewat `loadGarminConfig()`? Cara memeriksa: grep `GARMIN_API_BASE_URL` dan `GARMIN_TOKEN_ENDPOINT` di `tests/` sebelum menetapkan aturan validasi.

---

## Fase 2: Kontrak Boundary, Auth Resilience, HTTP Client & Range Engine

### [x] Seluruh parameter tanggal & segmen URL path tervalidasi ketat dan di-encode aman
- **Area kode:** `src/tools/schemas.ts`, `src/client/endpoints.ts`, `tests/schemas.test.ts`, `tests/garmin-client.test.ts`.
- **Dependensi:** Fase 1.
- **Detail perubahan:**
  - Di `src/client/endpoints.ts` (`buildEndpoint`): ganti interpolasi langsung dengan `encodeURIComponent(String(val))`.
  - Di `src/tools/schemas.ts`:
    - Ekspor `calendarDateSchema` (`z.string().regex(/^\d{4}-\d{2}-\d{2}$/)` + validasi tanggal kalender riil menggunakan `parseUtcDate` agar `"2026-02-30"` ditolak).
    - Terapkan `calendarDateSchema` pada `dateRangeSchemaProps` dan validasi dalam `resolveDateRange` (mengembalikan error terstruktur, bukan uncaught throw).
    - Tambahkan helper validasi rentang tanggal opsional (`resolveOptionalDateRange`) untuk mendeteksi konflik `startDate`/`fromDate`, `endDate`/`toDate`, dan `start > end`.
- **Verifikasi:**
  - **RED:** Tambah test di `tests/schemas.test.ts` (tanggal invalid `"2026-02-30"`, `"../hack"`, konflik alias tanggal) dan di `tests/garmin-client.test.ts` (`buildEndpoint` dengan karakter `/`, `?`, `..` harus di-encode) → jalankan `pnpm test tests/schemas.test.ts tests/garmin-client.test.ts` dan pastikan gagal.
  - **GREEN:** Implementasikan perubahan → `pnpm test tests/schemas.test.ts tests/garmin-client.test.ts` lulus.

### [x] `GarminAuthManager` tahan terhadap hang, thundering herd konkuren, redirect tak terduga, dan kebocoran `maskSecret`
- **Area kode:** `src/client/auth.ts`, `tests/auth.test.ts`.
- **Dependensi:** Tugas 2.
- **Detail perubahan:**
  - Tambahkan `signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS)` dan `redirect: "error"` pada `executeExchange` di `src/client/auth.ts`.
  - Tambahkan *in-flight promise deduplication* (`private inFlightTokenPromise: Promise<string> | null = null`) pada `getValidToken` / `refreshToken` sehingga 4 request paralel saat token kosong/expired hanya mengeksekusi **1 kali** POST token exchange.
  - Ubah `throw new Error(...)` pada `src/client/auth.ts:280-282` menjadi `new GarminAuthError("UPSTREAM_ERROR", ...)`.
  - Potong dan sanitasi `sanitizedBody` di `src/client/auth.ts:242` (maks 300 karakter, hapus karakter kontrol).
  - Perkuat `maskSecret()` (`src/client/auth.ts:96-100`): untuk secret < 16 karakter tampilkan `***` penuh; untuk ≥ 16 karakter tampilkan `***...${secret.slice(-4)}`.
- **Verifikasi:**
  - **RED:** Tambah test di `tests/auth.test.ts`: (a) 4 panggilan `getValidToken()` konkuren hanya memicu 1 `fetchFn` call, (b) response token kosong/format tak terduga melempar `GarminAuthError` berkode `"UPSTREAM_ERROR"`, (c) `executeExchange` meneruskan `signal` & `redirect: "error"`, (d) `maskSecret("1234567890")` tidak membocorkan 8 karakter, (e) JSON cache korup pada `FileCacheStorage` & HTTP 429 pada token exchange → pastikan gagal dulu.
  - **GREEN:** Terapkan perubahan → `pnpm test tests/auth.test.ts` lulus.

### [x] `GarminHttpClient` menegakkan batas ukuran FIT, `redirect: "error"`, `emptyValue` untuk endpoint array, dan sanitasi error seragam
- **Area kode:** `src/client/garmin-client.ts`, `tests/garmin-client.test.ts`.
- **Dependensi:** Tugas 3, Tugas 4.
- **Detail perubahan:**
  - Set `redirect: "error"` pada opsi `fetch` di `src/client/garmin-client.ts`.
  - Tambahkan konstanta `MAX_FIT_DOWNLOAD_BYTES = 25 * 1024 * 1024` (25 MB): validasi header `Content-Length` sebelum membaca `response.arrayBuffer()`, serta cek `buffer.byteLength <= MAX_FIT_DOWNLOAD_BYTES` setelahnya (kembalikan `ApiError` jika melebihi).
  - Tambahkan opsi `emptyValue?: T` pada `request<T>()`; kirim `emptyValue: []` untuk seluruh endpoint bertipe array (`searchActivities`, `getBodyBattery`, `getSleepSummariesRange`, `getStressRange`, `getStepsRange`, `getHydrationRange`, `getWellnessActivitiesRange`, `getHeartRateZones`).
  - Bungkus blok catch kegagalan refresh token 401 (`src/client/garmin-client.ts:253`) dengan `sanitizeMessage(..., token, this.authManager.getApiKey?.())`.
  - Potong & sanitasi `sanitizedBody` pada error HTTP (`L319, L326`) maksimal 300 karakter.
- **Verifikasi:**
  - **RED:** Tambah test di `tests/garmin-client.test.ts`: respons 204 pada `searchActivities` harus mengembalikan `[]` (bukan `{}`); `Content-Length` > 25 MB ditolak; catch refresh 401 menyamarkan token/API key; error body 10.000 karakter dipotong ke ≤ 300 karakter → pastikan gagal.
  - **GREEN:** Implementasikan perubahan → `pnpm test tests/garmin-client.test.ts` lulus.

### [x] Adaptive bisecting tidak terpicu pada `NETWORK_ERROR`, fail-fast `maxRequests`, dan konsolidasi fungsi merge
- **Area kode:** `src/client/range.ts`, `tests/range.test.ts`.
- **Dependensi:** Tugas 5.
- **Detail perubahan:**
  - Ubah `src/client/range.ts:474`: ganti kondisi `isBadRange` menjadi `res.statusCode === 400 || res.errorCode === "BAD_REQUEST"` agar `NETWORK_ERROR` (`statusCode === undefined`) tidak memicu biseksi rekursif.
  - Tambahkan pemeriksaan fail-fast di `fetchChunkedRange` **sebelum** memanggil `splitDateRange()` / loop request: hitung `totalDays = countInclusiveDays(startDate, endDate)` dan jika `effectiveMaxDays && Math.ceil(totalDays / effectiveMaxDays) > maxRequests` langsung kembalikan `ApiError` tanpa mengalokasi ribuan chunk atau menembak 20 request sia-sia.
  - Konsolidasikan 5 fungsi merge identik (`mergeSleepSummaries`, `mergeBodyBatteryReports`, `mergeStressRange`, `mergeStepsDailyStats`, `mergeDailyHydration`) agar mendelegasikan ke satu generic helper internal `mergeUniqueByKey<T>(chunks, keyFn)` tanpa mengubah signature ekspor publik.
- **Verifikasi:**
  - **RED:** Tambah test di `tests/range.test.ts`: (a) `NETWORK_ERROR` pada mode adaptive tidak memicu biseksi (total fetch = 1), (b) rentang 1000 hari dengan `maxDays=28, maxRequests=20` langsung fail-fast dengan 0 fetch call, (c) unit test untuk `mergeStepsDailyStats`, `mergeDailyHydration`, `mergeDailySummariesV2`, dan `mergeWellnessActivitiesRange` → pastikan gagal.
  - **GREEN:** Terapkan perubahan → `pnpm test tests/range.test.ts` lulus.

### Checkpoint 1 (Setelah Tugas 1–6)
- [x] `pnpm run build && pnpm run typecheck && pnpm test` lulus 100%.
- [x] Seluruh kontrak client, auth, range, dan schema terverifikasi sebelum menyentuh FIT engine.

---

## Fase 3: Parser Biner FIT, Formatter Bersama & Dekomposisi `src/fit/analytics.ts`

### [x] `FitTelemetryParser` aman dari ZIP bomb, out-of-bounds read, desinkronisasi stream FIT, dan sentinel invalid
- **Area kode:** `src/fit/parser.ts`, `tests/fit-parser.test.ts`.
- **Dependensi:** Tidak ada dependensi kode dari Fase 2 (dapat dikerjakan setelah Checkpoint 1).
- **Detail perubahan:**
  - **ZIP extraction (`extractFitFromZip`):**
    - Periksa `compressionMethod = view.getUint16(offset + 8, true)`: dukung metode `0` (STORE → slice langsung) dan metode `8` (DEFLATE → `zlib.inflateRawSync(rawSlice, { maxOutputLength: 50 * 1024 * 1024 })`).
    - Iterasi entri ZIP jika multi-entry untuk menemukan entri berakhiran `.fit` (fallback entri pertama jika tidak ada ekstensi).
  - **Bounds & CRC (`parse`):**
    - Cek `if (buffer.byteLength < 12) throw new Error(...)` tepat setelah `extractFitFromZip`.
    - Ubah `endOffset = headerSize + dataSize` (tidak lagi memotong 2 byte saat FIT tanpa trailing CRC; panjang sudah dijamin `<= buffer.byteLength`).
    - Validasi `offset < endOffset` dan `offset + numDevFields * 3 <= endOffset` saat membaca `hasDevData`.
  - **Protokol FIT penuh:**
    - Simpan `isLittleEndian: boolean` dan `devDataByteSize: number` (akumulasi ukuran byte tiap developer field) di `MessageDef`.
    - Tangani Compressed Timestamp Header (`(recordHeader & 0x80) !== 0`): ekstrak `localMsgType = (recordHeader >> 5) & 0x03`, rekonstruksi 5-bit offset timestamp dari timestamp terakhir, dan parse Data Message secara normal.
    - Gunakan `def.isLittleEndian` pada seluruh pembacaan `DataView` di Data Message, lalu selalu maju `offset += def.devDataByteSize` setelah membaca `def.fields`.
    - Filter nilai sentinel invalid FIT sebelum menugaskan ke `TelemetryPoint` (`0xFF` untuk uint8 HR/cadence, `0xFFFF` untuk uint16 speed/power/altitude, `0xFFFFFFFF` untuk uint32 distance/enhanced_speed/enhanced_altitude, `0x7FFFFFFF` untuk sint32 lat/lon).
- **Verifikasi:**
  - **RED:** Tambahkan fixture biner FIT & ZIP terarah di `tests/fit-parser.test.ts` yang menguji: (a) Record #20 lengkap (HR, cadence, power, speed, distance, altitude, GPS), (b) Compressed Timestamp Header tidak merusak record berikutnya, (c) FIT dengan Developer Data Fields (Connect IQ) tetap sinkron, (d) FIT Big-Endian, (e) sentinel invalid (`HR=0xFF`, `power=0xFFFF`) diabaikan, (f) ZIP metode STORE & DEFLATE, (g) ZIP bomb melebihi `maxOutputLength` ditolak, (h) FIT tanpa CRC tidak kehilangan 2 byte terakhir → jalankan `pnpm test tests/fit-parser.test.ts` dan pastikan gagal.
  - **GREEN:** Terapkan perbaikan di `src/fit/parser.ts` → `pnpm test tests/fit-parser.test.ts` lulus.

### [x] Formatter pace/durasi dikonsolidasikan ke modul bersama dan bug `"04:60 /km"` diperbaiki
- **Area kode:** `src/fit/formatters.ts` *(usulan baru)*, `src/fit/downsampler.ts`, `src/fit/analytics.ts`, `tests/downsampler.test.ts`.
- **Dependensi:** Tidak ada (prasyarat sebelum memecah `src/fit/analytics.ts`).
- **Detail perubahan:**
  - Buat `src/fit/formatters.ts` yang mengekspor `formatDuration(totalSeconds)` dan `formatPaceFromSpeed(metersPerSecond)` dengan pembulatan `Math.round(secondsPerKm)` sebelum dibagi 60.
  - Di `src/fit/downsampler.ts`, delegasikan `formatPace` ke `formatPaceFromSpeed` (pertahankan return `string | undefined` untuk kompatibilitas kontrak ekspor).
  - Di `src/fit/analytics.ts`, re-export `formatDuration` dan `formatPaceFromSpeed` dari `./formatters.js`.
- **Verifikasi:**
  - **RED:** Tambahkan test boundary di `tests/downsampler.test.ts`: `formatPace(3.338)` (`299.58s/km`) harus mengembalikan `"05:00 /km"` (bukan `"04:60 /km"`), plus test sampling `"10s"`, `elevationGainMeters`, dan `vo2MaxExact` → jalankan `pnpm test tests/downsampler.test.ts` dan pastikan gagal.
  - **GREEN:** Buat `src/fit/formatters.ts` & perbarui `downsampler.ts` → `pnpm test tests/downsampler.test.ts` lulus.

### [x] Monolit `src/fit/analytics.ts` (1.192 baris) dipecah ke modul domain fokus, missing HR selaras, dan kompleksitas window scan dioptimalkan
- **Area kode:** `src/fit/analytics.ts` (menjadi barrel re-export), `src/fit/decoupling.ts` *(usulan baru)*, `src/fit/comparison.ts` *(usulan baru)*, `src/fit/personal-records.ts` *(usulan baru)*, `src/fit/hr-zones.ts` *(usulan baru)*, `src/fit/window-analysis.ts` *(usulan baru)*, `tests/analytics.test.ts`.
- **Dependensi:** Tugas 8 (`src/fit/formatters.ts`).
- **Detail perubahan:**
  - Pisahkan `src/fit/analytics.ts` ke 5 modul domain fokus (masing-masing < 350 baris) sambil mempertahankan seluruh ekspor publik di `src/fit/analytics.ts` sebagai barrel re-export agar consumer existing tidak putus.
  - Di `src/fit/window-analysis.ts`:
    - Selaraskan perlakuan missing HR (`hr === undefined || hr <= 0`) pada sampel aktif agar masuk `unrecordedSeconds` (bukan Zona 0 / Rest), konsisten dengan prinsip `unrecordedSeconds`.
    - Ubah `getInterpolatedDistance` menjadi binary search (`O(log N)`).
    - Ubah loop segmen di `analyzeActivityWindow` menjadi single-pass / pointer-indexed (`O(N + S)` alih-alih `O(S * N)`).
- **Verifikasi:**
  - **RED:** Tambah test karakterisasi & regresi di `tests/analytics.test.ts` yang memastikan sample aktif dengan `heartRate: undefined` masuk `unrecordedSeconds` (bukan Z0), serta benchmark/skenario 10.000 titik dengan 50 segmen tetap akurat → pastikan tes missing HR gagal sebelum perbaikan.
  - **GREEN & REFACTOR:** Lakukan pemecahan modul dan optimasi → `pnpm test tests/analytics.test.ts` & `pnpm run build` lulus, dan setiap file di `src/fit/` berukuran < 400 baris.

### Checkpoint 2 (Setelah Tugas 7–9)
- [x] `pnpm run build && pnpm run typecheck && pnpm test` lulus 100%.
- [x] Tidak ada file di `src/fit/` yang melampaui 500 baris.

---

## Fase 4: Hardening MCP Tool Handlers, Tipe DTO, Test Suite & Dokumentasi

### [x] Tool handlers menghilangkan silent failure, menduplikasi helper FIT ke modul bersama, memperketat batas Zod, dan memperbaiki tipe `garmin-api.ts`
- **Area kode:** `src/tools/wellness.ts`, `src/tools/activities.ts`, `src/tools/streams.ts`, `src/tools/fit-helper.ts` *(usulan baru)*, `src/types/garmin-api.ts`, `tests/wellness.test.ts`, `tests/activities.test.ts`, `tests/streams.test.ts`.
- **Dependensi:** Tugas 3 (`calendarDateSchema`, `resolveOptionalDateRange`), Tugas 7, Tugas 9.
- **Detail perubahan:**
  - **`src/tools/wellness.ts`:**
    - `garmin_get_daily_wellness_snapshot`: jika seluruh 4 panggilan gagal, kembalikan `errorResult(...)` berisi ringkasan kegagalan; jika sebagian gagal, sertakan field `partialErrors` di payload hasil.
    - Terapkan `calendarDateSchema` pada semua tool tanggal tunggal (`garmin_get_daily_wellness_snapshot`, `garmin_get_sleep_details`, `garmin_get_hrv_data`, `garmin_get_daily_summary`, `garmin_get_fitness_age`, `garmin_get_daily_heart_rate_intraday`, `garmin_get_spo2_data`).
    - Bungkus `countInclusiveDays` di `garmin_get_daily_summaries_range` dalam `try/catch` yang mengembalikan `errorResult(...)`.
    - Tambahkan `.max(96)` pada `chunks` di `garmin_get_body_battery`.
  - **`src/tools/fit-helper.ts` *(usulan baru)* + `src/tools/activities.ts` + `src/tools/streams.ts`:**
    - Ekstrak blok FIT parse + sandbox fallback yang terduplikasi ke helper bersama `parseFitOrSandboxFallback`.
    - Di `garmin_get_activity_details`: hilangkan `catch {}` kosong; teruskan alasan kegagalan `fitRes.message` / exception ke `fallbackReason` (mode `auto`) atau `reliability.reasons` (mode `streams`).
    - Di `garmin_search_activities`: gunakan `resolveOptionalDateRange`, tambah `.max(50)` untuk array filter dan `.max(200)` untuk `search`.
    - Di `garmin_analyze_activity_window`: tambah `.max(100)` pada `segments`, `.max(86400 * 7)` pada `startOffsetSeconds` & `durationSeconds`, serta perbarui deskripsi tool (`L491`) agar sesuai perilaku aktual (`unrecordedSeconds`).
    - Hapus unused import `calculateAerobicDecoupling` di `src/tools/activities.ts:10`.
  - **`src/types/garmin-api.ts`:**
    - Perbaiki `GarminWeightRangeData.totalAverage` (dukung objek `WeightAverageDTO | number`) dan lengkapi properti aktual `GarminUserDailySummaryV2` (`movement`, `calories`, `heartRate`, `stress`) sehingga `as` cast di `wellness.ts:436-488` dan `tests/range.test.ts:328` dapat dihilangkan.
- **Verifikasi:**
  - **RED:** Tambah test di `tests/wellness.test.ts` (total error 4/4 → `isError: true`, partial error 1/4 → `partialErrors` terisi, tanggal invalid di `daily_summaries_range` → `isError: true` bukan throw) dan di `tests/activities.test.ts` (error FIT 429 diteruskan ke `fallbackReason`, `segments: 101` ditolak Zod, konflik alias tanggal ditolak) → jalankan `pnpm test tests/wellness.test.ts tests/activities.test.ts tests/streams.test.ts` dan pastikan gagal.
  - **GREEN:** Terapkan perubahan → ketiga file test dan `tests/coverage.test.ts` lulus.

### [x] Test suite bebas ketergantungan internal SDK `_registeredTools` dan seluruh file test lolos `typecheck`
- **Area kode:** `tests/helpers/mcp-test-harness.ts` *(usulan baru)*, `tests/wellness.test.ts`, `tests/activities.test.ts`, `tests/streams.test.ts`, `tests/coverage.test.ts`, `tests/range.test.ts`.
- **Dependensi:** Tugas 1 (`tsconfig.test.json`), Tugas 10.
- **Detail perubahan:**
  - Buat `tests/helpers/mcp-test-harness.ts` yang menangkap registrasi tool secara resmi lewat `vi.spyOn(server, "registerTool")` (atau InMemoryTransport MCP SDK resmi) sehingga test tidak lagi mengakses private field `(server as any)._registeredTools`.
  - Migrasikan 4 file test (`wellness.test.ts`, `activities.test.ts`, `streams.test.ts`, `coverage.test.ts`) ke harness baru.
  - Hapus cast `as unknown as number` di `tests/range.test.ts:328`.
- **Verifikasi:**
  - `grep -rn "_registeredTools" tests/` menghasilkan 0 kecocokan.
  - `pnpm run typecheck && pnpm run typecheck:tests && pnpm test` seluruhnya lulus.

### [x] Dokumentasi `.agents/rules/project-context.md` dan `README.md` 100% sinkron dengan implementasi aktual
- **Area kode:** `.agents/rules/project-context.md`, `README.md`.
- **Dependensi:** Seluruh tugas sebelumnya (Tugas 1–11).
- **Detail perubahan:**
  - Perbarui `.agents/rules/project-context.md`: versi `0.2.0`, katalog lengkap 25 MCP tools, layout direktori terbaru (termasuk `endpoints.ts`, `range.ts`, `schemas.ts`, `registry.ts`, modul `src/fit/*` hasil pemecahan, `fit-helper.ts`, `vitest.live.config.ts`, `tsconfig.test.json`, seluruh file test), env `GARMIN_TOKEN_CACHE_PATH`, dan perintah `pnpm run typecheck`.
  - Perbarui `README.md`: hapus angka jumlah unit test yang di-hardcode (baris 133) atau ganti dengan deskripsi cakupan suite yang tidak mudah basi, serta sinkronkan deskripsi `typecheck`.
- **Verifikasi:**
  - Bandingkan jumlah tool di `.agents/rules/project-context.md` dengan `Object.keys(TOOL_ENDPOINT_REGISTRY).length` (harus sama-sama 25).
  - Jalankan verifikasi penuh akhir: `pnpm run build && pnpm run typecheck && pnpm run typecheck:tests && pnpm test && pnpm audit`.

---

## Ringkasan Pemetaan Cakupan Audit

| Kategori Audit | Jumlah Temuan | Tugas Penanganan |
|---|---|---|
| Critical Code Quality (FIT/ZIP) | 2 | Tugas 7 |
| High/Required Code Quality | 8 | Tugas 4, 5, 6, 8, 9, 10, 12 |
| High Security (OWASP) | 3 | Tugas 2, 3, 5, 7 |
| Medium Security & Quality | 12 | Tugas 2, 3, 4, 5, 6, 7, 10, 11 |
| Dependency Security (Batch 1) | 10 CVE transitif | Tugas 1 |
| Hygiene & Documentation Drift | 3 | Tugas 1, 10, 11, 12 |

---

## Progres

### 2026-12-05 — Fase 1 Selesai (Tugas 1 & Tugas 2)
- **Repositori & Branch:** `garmin-mcp` (`main...origin/main`)
- **Commit `HEAD`:** `ca25267d3a810d9586e37b9385ecaaeb1a4ea2de`
- **Status Working Tree & Hash SHA-256 File Terkait:**
  - `package.json` (`M`): `9c1b45b1bbc1949da3598b9213f6c4bd4c297f702a3544e35d85b7751cf99971`
  - `pnpm-lock.yaml` (`M`): `b9dffa05fbf1b72ed187204afb340c808368947f81c5613dcbfada53241d4159`
  - `tsconfig.test.json` (`??`, baru): `23b172868a9b480f6daa1aaeed654b3ae47a8515ff57361c8fbc0d87539a626a`
  - `src/config.ts` (`M`): `00633bc39e3a4c0ba0e08397ac4bdce7b72ed82a7c2e6b2ae379d8cf17452385`
  - `src/client/auth.ts` (`M`): `a7bd922cd31fc08eacabea47f4fa21fcf9cd52a2e4e3ca59ec345b356d6dcb35`
  - `tests/auth.test.ts` (`M`): `b939116c19fad1d187204afb340c808368947f81c5613dcbfada53241d4159`
  - `src/.DS_Store`: dihapus dari lokal (`untracked` / `.gitignore`).
- **Hasil Pemeriksaan (setelah edit terakhir):**
  - `pnpm audit`: **Lulus** — `No known vulnerabilities found` (`@modelcontextprotocol/sdk@1.32.2`, `@hono/node-server@2.1.11`, `cross-spawn@7.1.2`, `hono@4.13.23`).
  - `pnpm run build`: **Lulus** (`tsc` exit 0).
  - `pnpm run typecheck`: **Lulus** (`tsc --noEmit` exit 0).
  - `pnpm test`: **Lulus** — 11 file test, **132/132** test lulus (termasuk 4 test TDD Fase 1 di `tests/auth.test.ts` yang terverifikasi RED sebelum implementasi).
  - `pnpm run typecheck:tests`: **Gagal (pre-existing, di luar cakupan Fase 1)** — 6 error tipe pra-eksisting di `tests/activities.test.ts` (3), `tests/wellness.test.ts` (1) terkait properti privat `_requestHandlers`, dan `tests/live-integration.test.ts` (2) terkait tipe `GarminActivitySummary` vs `ActivityRawInput`. Dijadwalkan selesai di Fase 4 (Tugas 11).
- **Langkah Berikutnya:** Lanjut ke **Fase 2** (Tugas 3–6: `schemas.ts` & `endpoints.ts`, hardening `GarminAuthManager` & `GarminHttpClient`, serta perbaikan `range.ts`).

### 2026-12-05 — Fase 2 & Checkpoint 1 Selesai (Tugas 3–6)
- **Repositori & Branch:** `garmin-mcp` (`main...origin/main`)
- **Commit `HEAD`:** `ca25267d3a810d9586e37b9385ecaaeb1a4ea2de`
- **Status Working Tree & Hash SHA-256 File Terkait Fase 2:**
  - `src/tools/schemas.ts` (`M`): `2baa8ec5ec55ca2c67e16f0026123186a700fee50128ff2eaf012fcb0c89fde9`
  - `src/client/endpoints.ts` (`M`): `90b6be974d9d21b756ec8609178e0368527ff8ca87a8937b17ba69642fd537b1`
  - `src/client/auth.ts` (`M`): `4a3e30fedb32990686233fba4650f8ad0b3dac0cb996fd6aeb360090ad19a225`
  - `src/client/garmin-client.ts` (`M`): `5f3b753ec683034995d7d9ef6a6208b2c79f27bcdadcff92e2718bc14d97747c`
  - `src/client/range.ts` (`M`): `3d7c6a9354e738370140f4184749a2373356eef685be8bfe11e01de26f42d9cf`
  - `tests/schemas.test.ts` (`M`): `2aa2154c3737bc94a2cd84dcd596a3b13c3a61756139d6c656f04b4c4ad0a845`
  - `tests/auth.test.ts` (`M`): `5c87ff167e52dcf087ed160ed52d83109df59b8eaaf6226a770714334ead8a5a`
  - `tests/garmin-client.test.ts` (`M`): `4151f20b3cf1b48da94f993f2da560f2aaf790c7aa8603f2fd70b52bdd6537aa`
  - `tests/range.test.ts` (`M`): `87058cce167bc2ba475906430d590c423e487477d77178fbd0be7abfaa117f92`
- **Hasil Pemeriksaan (Checkpoint 1 setelah edit kode terakhir):**
  - `pnpm run build`: **Lulus** (`tsc` exit 0).
  - `pnpm run typecheck`: **Lulus** (`tsc --noEmit` exit 0).
  - `pnpm test`: **Lulus** — 11 file test, **147/147** test lulus (15 test baru pada Fase 2 seluruhnya diverifikasi RED sebelum implementasi).
  - `pnpm audit`: **Lulus** — `No known vulnerabilities found`.
- **Langkah Berikutnya:** Lanjut ke **Fase 3** (Tugas 7–9: hardening `FitTelemetryParser`, konsolidasi `formatters.ts`, dan pemecahan `src/fit/analytics.ts`).

### 2026-12-05 — Fase 3 & Checkpoint 2 Selesai (Tugas 7–9)
- **Repositori & Branch:** `garmin-mcp` (`main...origin/main`)
- **Commit `HEAD`:** `ca25267d3a810d9586e37b9385ecaaeb1a4ea2de`
- **Status Working Tree & Hash SHA-256 File Terkait Fase 3:**
  - `src/fit/parser.ts` (`M`, 444 baris): `7a07004f8d04158799709144739ae08bd56ea28b3d00f2c7325ad97ab00d5f9a`
  - `src/fit/formatters.ts` (`??`, baru, 28 baris): `72f31f131676c819c39cc7c9a3637ff988747b53f11a2419a5c7a463e83d8b6d`
  - `src/fit/downsampler.ts` (`M`, 144 baris): `c6a507e672579bd26e5fcf3b2451bd1e32fbaad4c2c587b5708706a1b7c8e5c6`
  - `src/fit/shared.ts` (`??`, baru, 31 baris): `1fdd071ab7559922f9b9b6da300a1d5a3cedf9c108cf6ce892556e4f658f2636`
  - `src/fit/decoupling.ts` (`??`, baru, 357 baris): `308f931a3ce69bc38f737206189d6689923945818b90c2e9c15e04de8ffd0c06`
  - `src/fit/comparison.ts` (`??`, baru, 146 baris): `7a53d492f4cb099519a82f360e1f222a94f074e8193176d40dfafdd1420bd736`
  - `src/fit/personal-records.ts` (`??`, baru, 97 baris): `772369ef32f9b62649280d04ba3e1b3f6886c064d2fdfc09d6b607d20d558450`
  - `src/fit/hr-zones.ts` (`??`, baru, 104 baris): `93fb2fff172d0fd343e38f7a61bd8836d781a6e81f0c03164803654640642311`
  - `src/fit/window-analysis.ts` (`??`, baru, 368 baris): `50f44bdabd0843b9a4f7af5dd3fc71138a563db31365b82b02b2df7796e5c23f`
  - `src/fit/analytics.ts` (`M`, barrel 27 baris): `29f6dcdb455884474893715b581a7e6406bdc614ec99186a8f830e6950abd8bb`
  - `tests/fit-parser.test.ts` (`M`): `f7f2418074ed1bfa137dc64aa5b78d9856aad9105a75c76a029b3ee3b66afdb5`
  - `tests/downsampler.test.ts` (`M`): `c59e28d08d7dc90b36c0efd54652dec2cd288f2f66046b4261c25d24e6e05e28`
  - `tests/analytics.test.ts` (`M`): `642f05198bc87f90eb184dc13dd318a1234a581ecc0bd764129ce647dd7d4e32`
- **Hasil Pemeriksaan (Checkpoint 2 setelah edit kode terakhir):**
  - `wc -l src/fit/*.ts`: seluruh 10 file `< 450` baris (modul analitik seluruhnya `< 370` baris).
  - `pnpm run build`: **Lulus** (`tsc` exit 0).
  - `pnpm run typecheck`: **Lulus** (`tsc --noEmit` exit 0).
  - `pnpm test`: **Lulus** — 11 file test, **157/157** test lulus (10 test baru pada Fase 3 terverifikasi RED sebelum implementasi).
  - `pnpm audit`: **Lulus** — `No known vulnerabilities found`.
- **Langkah Berikutnya:** Lanjut ke **Fase 4** (Tugas 10–12: hardening MCP tool handlers, tipe `garmin-api.ts`, migrasi test suite dari `_registeredTools`, dan sinkronisasi penuh `.agents/rules/project-context.md` + `README.md`).

### 2026-12-05 — Fase 4 Selesai (Tugas 10–12)
- **Repositori & Branch:** `garmin-mcp` (`main...origin/main`)
- **Commit `HEAD`:** `ca25267d3a810d9586e37b9385ecaaeb1a4ea2de`
- **Status Working Tree & Hash SHA-256 File Terkait Fase 4:**
  - `src/types/biometrics.ts` (`M`): `d221ff76354928e354140661de6d91d67a3f11446d3c0f1fbc2c91eaec708840`
  - `src/types/garmin-api.ts` (`M`): `1d44bb4191e7792cd312ef93c2ba03690c21ac7c918fbe2fda952df1a546c505`
  - `src/fit/shared.ts` (`??`, diperbarui di Fase 4): `66cebd238a4ec6179c2f5d932581ab5357e6469939a14c72e7fe7a1d4bcb77a2`
  - `src/fit/decoupling.ts` (`??`, diperbarui di Fase 4): `5acac81406c4208f667dcbabe14c99f6591625014b3c0f5c4f92af22d8119609`
  - `src/tools/schemas.ts` (`M`): `5544ca1aa978571a4654d911ff7ca4c0f43e03c1351726cac9016de4f7766f5f`
  - `src/tools/fit-helper.ts` (`??`, baru): `8a629357decf134e63d5bff795d5e28b3d411dd05c8212ea438f55ec46d93d68`
  - `src/tools/wellness.ts` (`M`): `02180a013cffcba3944b26408729283def94acc256be525a69ced59ffd9186b3`
  - `src/tools/activities.ts` (`M`): `f86f56f5bafff9aba96e24a85d3cdd7dc693b9897b0afa93583108d65ebe22d1`
  - `src/tools/streams.ts` (`M`): `6bd61657e3757382ad656b63f3c99d59b4e2f577f9731a9891e6fe3618a5b113`
  - `tests/helpers/mcp-test-harness.ts` (`??`, baru): `b14a38fb1541c94720e766dc50879bd19c1977ee8da8114cf13e6f70a9d96fea`
  - `tests/wellness.test.ts` (`M`): `fe33b48d80cf9eb0748c4798e1487dced503e6f99fd24c2b9619194c76bdf40e`
  - `tests/activities.test.ts` (`M`): `c6909a5dc048e8d6d74501aed0cfa30eb8705135fcaba212e90b703fbd026186`
  - `tests/streams.test.ts` (`M`): `de76f858dd40ae6cd7d5e4237bb95d650784e8c51e765701917066e2a8d2e012`
  - `tests/coverage.test.ts` (`M`): `1b9e0822217705c5aa271dd2d976fd78266eec8344c2d7a83ffa97e32d61a2a3`
  - `tests/range.test.ts` (`M`): `6924494ad9bfdf85240a5b0a87eb07c219fb20ac9b04714c869bade9879b33b5`
  - `tests/live-integration.test.ts` (`M`): `10edf7d6e048778d9de38f0bcbd44103764db9b53451d4df85536071c340404a`
  - `.agents/rules/project-context.md` (`M`): `70a5498c926483fb566c0bf669fcf92ae334d79e9a4c8bc1b7b2afd1fc25e385`
  - `README.md` (`M`): `0d877cac824d4b0cca1c1f75ac84f8712e34297cfb6e32a94b2bda7d239bb1e9`
- **Hasil Pemeriksaan Akhir (setelah edit terakhir seluruh `garmin-mcp`):**
  - `grep -rn "_registeredTools\|_requestHandlers" tests/`: **Lulus** (`CLEAN: no private SDK props` — 0 kecocokan).
  - `Object.keys(TOOL_ENDPOINT_REGISTRY).length`: **25 tools** (sinkron dengan `.agents/rules/project-context.md` & `README.md`).
  - `pnpm run build`: **Lulus** (`tsc` exit 0).
  - `pnpm run typecheck`: **Lulus** (`tsc --noEmit` exit 0).
  - `pnpm run typecheck:tests`: **Lulus** (`tsc -p tsconfig.test.json --noEmit` exit 0, 0 error).
  - `pnpm test`: **Lulus** — 11 file test, **162/162** test lulus (5 test baru Fase 4 di `tests/wellness.test.ts` & `tests/activities.test.ts` terverifikasi RED sebelum implementasi).
  - `pnpm audit`: **Lulus** — `No known vulnerabilities found`.
- **Status Plan:** Seluruh **Fase 1–4 (Tugas 1–12)** untuk `garmin-mcp` telah selesai 100%.
- **Langkah Berikutnya:** Siap melanjutkan ke rencana remediasi `intervals-icu-mcp` jika disetujui pengguna (`garmin-mcp` belum di-commit sesuai aturan working tree).
