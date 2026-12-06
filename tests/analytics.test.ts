import { describe, expect, it } from "vitest";

import {
  analyzeActivityWindow,
  calculateAerobicDecoupling,
  calculateAerobicDecouplingFromSplits,
  calculateAerobicDecouplingFromStream,
  compareActivities,
  extractActivitySplits,
  findPersonalRecords,
  formatDuration,
  formatPaceFromSpeed,
  normalizeHeartRateZones,
} from "../src/fit/analytics.js";
import type { TelemetryPoint } from "../src/types/biometrics.js";

describe("Fit Analytics & Running Science (TDD)", () => {
  describe("extractActivitySplits", () => {
    it("harus mengekstrak splits dari splitSummaries, splits, atau lapDTOs", () => {
      const mockActivity = {
        splitSummaries: [
          { distance: 1000, duration: 320, averageHR: 144, averageSpeed: 3.125 },
          { distance: 1000, duration: 310, averageHR: 148, averageSpeed: 3.225 },
        ],
      };

      const splits = extractActivitySplits(mockActivity);
      expect(splits.length).toBe(2);
      expect(splits[0].distanceMeters).toBe(1000);
      expect(splits[0].durationSeconds).toBe(320);
      expect(splits[0].averageHeartRate).toBe(144);
      expect(splits[0].averageSpeed).toBe(3.125);
    });

    it("harus menangani data non-objek secara aman dan mengembalikan array kosong", () => {
      expect(extractActivitySplits(null)).toEqual([]);
      expect(extractActivitySplits(undefined)).toEqual([]);
      expect(extractActivitySplits("invalid")).toEqual([]);
    });
  });
  describe("formatDuration & formatPaceFromSpeed", () => {
    it("harus memformat detik ke format HH:MM:SS atau MM:SS dengan benar", () => {
      expect(formatDuration(65)).toBe("01:05");
      expect(formatDuration(3665)).toBe("01:01:05");
    });

    it("harus memformat speed (m/s) ke format pace MM:SS /km", () => {
      // 3.333 m/s = 300 s/km = 05:00 /km
      expect(formatPaceFromSpeed(3.3333)).toBe("05:00 /km");
      expect(formatPaceFromSpeed(0)).toBe("-");
    });
  });

  describe("calculateAerobicDecoupling", () => {
    describe("Stream-based Decoupling (Fase 3c TDD)", () => {
      it("harus menghitung decoupling dari kecepatan konstan + HR naik linear dengan hasil cocok hitungan tangan", () => {
        // 1200 detik (20 menit, memenuhi ambang minimum 1200 detik)
        // Kecepatan konstan 3.0 m/s (CV = 0, memenuhi ambang CV <= 0.15)
        // HR naik linear: HR(t) = 130 + 0.05 * t
        // Paruh 1 (t = 0..599): rata-rata HR = 130 + 0.05 * (599 / 2) = 144.975 bpm
        // Paruh 2 (t = 600..1199): rata-rata HR = 130 + 0.05 * ((600 + 1199) / 2) = 174.975 bpm
        // EF1 = 3.0 / 144.975 = 0.0206932...
        // EF2 = 3.0 / 174.975 = 0.0171453...
        // Decoupling % = ((EF1 - EF2) / EF1) * 100 = (1 - 144.975 / 174.975) * 100 = (30 / 174.975) * 100 = 17.1453...% -> 17.1%
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 130 + 0.05 * t,
          });
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.method).toBe("streams");
        expect(result.firstHalfAvgSpeed).toBe(3);
        expect(result.secondHalfAvgSpeed).toBe(3);
        expect(result.firstHalfAvgHr).toBe(145.0);
        expect(result.secondHalfAvgHr).toBe(175.0);
        expect(result.decouplingPct).toBe(17.1);
        expect(result.reliability?.reliable).toBe(true);
        expect(result.reliability?.reasons).toHaveLength(0);
        expect(result.assessment).toContain("Cardiac Drift Tinggi");
      });

      it("harus menghasilkan decoupling 0% bila kecepatan dan HR konstan", () => {
        // 1200 sampel dengan speed 3.0 m/s dan HR 150 bpm
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.method).toBe("streams");
        expect(result.decouplingPct).toBe(0);
        expect(result.firstHalfEf).toBe(result.secondHalfEf);
        expect(result.firstHalfAvgSpeed).toBe(3);
        expect(result.secondHalfAvgSpeed).toBe(3);
        expect(result.firstHalfAvgHr).toBe(150);
        expect(result.secondHalfAvgHr).toBe(150);
        expect(result.reliability?.reliable).toBe(true);
        expect(result.reliability?.reasons).toHaveLength(0);
        expect(result.assessment).toContain("Aerobik Sangat Stabil");
      });

      it("harus mengecualikan sampel berhenti (kecepatan hampir nol < 0.5 m/s)", () => {
        // 1200 sampel bergerak konstan (speed 3.0 m/s, HR 150)
        // Diselingi 300 sampel berhenti (speed 0 m/s atau 0.2 m/s, HR 80)
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
          // Tambahkan jeda berhenti setiap 400 detik
          if (t % 400 === 0) {
            for (let p = 0; p < 100; p++) {
              stream.push({
                timestamp: 1700000000000 + (t + 1) * 1000 + p * 1000,
                timeOffsetSeconds: t + 1 + p,
                speed: 0.1, // di bawah ambang CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS (0.5)
                heartRate: 80,
              });
            }
          }
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.method).toBe("streams");
        // Sampel berhenti tidak boleh merusak kalkulasi moving run
        expect(result.decouplingPct).toBe(0);
        expect(result.firstHalfAvgSpeed).toBe(3);
        expect(result.firstHalfAvgHr).toBe(150);
        expect(result.reliability?.reliable).toBe(true);
      });

      it("harus menangani celah rekaman (auto-pause 5 menit di tengah) tanpa menghitung jeda dan menghasilkan decoupling identik", () => {
        // Run Kontinu: 1200 detik konstan (speed 3.0 m/s, HR 150 bpm)
        const continuousStream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          continuousStream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
        }

        // Run dengan Jeda (Auto-pause 5 menit di tengah):
        // 600 sampel pertama (t = 0..599s)
        // Celah rekaman 300 detik (5 menit) di mana jam dijeda / auto-pause (tidak ada sampel)
        // 600 sampel kedua (t = 900..1499s)
        // Total titik sampel bergerak = 1200 titik
        const pausedStream: TelemetryPoint[] = [];
        for (let i = 0; i < 600; i++) {
          pausedStream.push({
            timestamp: 1700000000000 + i * 1000,
            timeOffsetSeconds: i,
            speed: 3.0,
            heartRate: 150,
          });
        }
        for (let i = 0; i < 600; i++) {
          const t = 600 + 300 + i; // Timestamp melompat 300 detik (5 menit)
          pausedStream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
        }

        const continuousRes = calculateAerobicDecouplingFromStream(continuousStream);
        const pausedRes = calculateAerobicDecouplingFromStream(pausedStream);

        // 1. Durasi bergerak total pada lari berjeda TIDAK menghitung jeda 5 menit (keduanya 1200 detik)
        expect(continuousRes.movingDurationSeconds).toBe(1200);
        expect(pausedRes.movingDurationSeconds).toBe(1200);

        // 2. Decoupling % harus identik dengan lari tanpa jeda (0%)
        expect(pausedRes.decouplingPct).toBe(continuousRes.decouplingPct);
        expect(pausedRes.decouplingPct).toBe(0);

        // 3. Metrik rata-rata per paruh harus identik
        expect(pausedRes.firstHalfAvgSpeed).toBe(continuousRes.firstHalfAvgSpeed);
        expect(pausedRes.secondHalfAvgSpeed).toBe(continuousRes.secondHalfAvgSpeed);
        expect(pausedRes.firstHalfAvgHr).toBe(continuousRes.firstHalfAvgHr);
        expect(pausedRes.secondHalfAvgHr).toBe(continuousRes.secondHalfAvgHr);
        expect(pausedRes.reliability?.reliable).toBe(true);
      });

      it("harus menghasilkan decoupling identik pada lari cardiac drift dengan jeda 5 menit di tengah", () => {
        // HR naik secara linier dari 130 ke 190 selama 1200 detik bergerak
        const continuousStream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          continuousStream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 130 + 0.05 * t,
          });
        }

        const pausedStream: TelemetryPoint[] = [];
        for (let i = 0; i < 600; i++) {
          pausedStream.push({
            timestamp: 1700000000000 + i * 1000,
            timeOffsetSeconds: i,
            speed: 3.0,
            heartRate: 130 + 0.05 * i,
          });
        }
        for (let i = 0; i < 600; i++) {
          const t = 600 + 300 + i; // Jeda 300 detik
          pausedStream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 130 + 0.05 * (600 + i), // Nilai fisiologis HR pada detik bergerak ke-(600+i)
          });
        }

        const continuousRes = calculateAerobicDecouplingFromStream(continuousStream);
        const pausedRes = calculateAerobicDecouplingFromStream(pausedStream);

        expect(pausedRes.movingDurationSeconds).toBe(1200);
        expect(pausedRes.decouplingPct).toBe(continuousRes.decouplingPct);
        expect(pausedRes.decouplingPct).toBe(17.1);
      });

      it("harus menandai lari pendek (< 20 menit) sebagai tidak andal", () => {
        // 600 sampel (10 menit, di bawah konvensi 1200 detik)
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 600; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.reliability?.reliable).toBe(false);
        expect(
          result.reliability?.reasons.some(
            (r) => r.includes("20 menit") || r.includes("1200"),
          ),
        ).toBe(true);
      });

      it("harus membagi paruh berdasarkan waktu gerak kumulatif pada interval sampel tidak seragam", () => {
        // Paruh 1: 60 sampel dengan dt = 10 detik (t = 0..590, total waktu = 600 detik)
        // Paruh 2: 600 sampel dengan dt = 1 detik (t = 600..1199, total waktu = 600 detik)
        // Total sampel = 660, total waktu gerak = 1200 detik
        const stream: TelemetryPoint[] = [];
        // Paruh 1 (sampling 10s): HR = 140 bpm, speed = 3.0 m/s
        for (let i = 0; i < 60; i++) {
          const t = i * 10;
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 140,
          });
        }
        // Paruh 2 (sampling 1s): HR = 154 bpm, speed = 3.0 m/s
        for (let i = 0; i < 600; i++) {
          const t = 600 + i;
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 154,
          });
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.method).toBe("streams");
        // Jika dibagi berdasarkan jumlah sampel (660 / 2 = 330), paruh 1 akan tercampur dengan paruh 2.
        // Dengan pembagian berbasis waktu gerak kumulatif (600s vs 600s):
        expect(result.firstHalfAvgHr).toBe(140);
        expect(result.secondHalfAvgHr).toBe(154);
        expect(result.firstHalfAvgSpeed).toBe(3);
        expect(result.secondHalfAvgSpeed).toBe(3);
        // Decoupling = (1 - 140 / 154) * 100 = 9.09% -> 9.1%
        expect(result.decouplingPct).toBe(9.1);
        expect(result.reliability?.reliable).toBe(true);
      });

      it("harus mendukung ambang durasi minimal kustom lewat parameter options", () => {
        // 600 detik (10 menit, di bawah default 1200s)
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 600; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: 150,
          });
        }

        // Default: tidak andal karena < 1200s
        const defaultRes = calculateAerobicDecouplingFromStream(stream);
        expect(defaultRes.reliability?.reliable).toBe(false);

        // Kustom: minMovingDurationSeconds = 600 -> andal
        const customRes = calculateAerobicDecouplingFromStream(stream, {
          minMovingDurationSeconds: 600,
        });
        expect(customRes.reliability?.reliable).toBe(true);
        expect(customRes.reliability?.reasons).toHaveLength(0);
      });

      it("harus menandai data HR hilang (> 15%) sebagai tidak andal", () => {
        // 1200 sampel bergerak: 300 sampel (25%) tanpa data HR (undefined)
        const stream: TelemetryPoint[] = [];
        for (let t = 0; t < 1200; t++) {
          stream.push({
            timestamp: 1700000000000 + t * 1000,
            timeOffsetSeconds: t,
            speed: 3.0,
            heartRate: t < 300 ? undefined : 150,
          });
        }

        const result = calculateAerobicDecouplingFromStream(stream);
        expect(result.reliability?.reliable).toBe(false);
        expect(
          result.reliability?.reasons.some(
            (r) => r.includes("15%") || r.includes("hilang"),
          ),
        ).toBe(true);
      });
    });

    describe("Splits-based Decoupling (Fallback)", () => {
      it("harus menghitung cardiac drift / aerobic decoupling dari splits dan menyertakan method: splits", () => {
        // Split 1-4 vs Split 5-8 (total durasi 2400s > 1200s, CV stabil)
        const splits = [
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
          { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
        ];

        const result = calculateAerobicDecoupling(splits);
        expect(result.method).toBe("splits");
        expect(result.decouplingPct).toBeDefined();
        expect(result.decouplingPct).toBeGreaterThan(5.0);
        expect(result.decouplingPct).toBeLessThan(6.0);
        expect(result.assessment).toContain("Drift");
        expect(result.reliability).toBeDefined();
        expect(result.reliability?.reliable).toBe(true);
      });

      it("harus mengembalikan undefined / reliable: false jika jumlah split tidak mencukupi (<2)", () => {
        const result = calculateAerobicDecoupling([{ distanceMeters: 1000, durationSeconds: 300 }]);
        expect(result.decouplingPct).toBeUndefined();
        expect(result.reliability?.reliable).toBe(false);
      });
    });
  });

  describe("compareActivities", () => {
    it("harus membandingkan dua aktivitas lari head-to-head dengan delta dan verdict yang jelas", () => {
      const actA = {
        activityId: 101,
        activityName: "Morning Easy Run",
        startTimeLocal: "2026-03-01 06:00:00",
        distance: 5000,
        duration: 1800, // 30:00, 6:00/km
        averageSpeed: 2.777,
        averageHR: 145,
        averageRunningCadenceInStepsPerMinute: 172,
        elevationGain: 20,
      };

      const actB = {
        activityId: 102,
        activityName: "Morning Progressive Run",
        startTimeLocal: "2026-03-08 06:00:00",
        distance: 5000,
        duration: 1650, // 27:30, 5:30/km
        averageSpeed: 3.03,
        averageHR: 142,
        averageRunningCadenceInStepsPerMinute: 176,
        elevationGain: 22,
      };

      const comparison = compareActivities(actA, actB);
      expect(comparison.activityA.id).toBe(101);
      expect(comparison.activityB.id).toBe(102);
      expect(comparison.comparisons.length).toBeGreaterThan(3);

      // Verifikasi metrik pace dan heart rate
      const paceMetric = comparison.comparisons.find((m) => m.metricName.includes("Pace"));
      expect(paceMetric).toBeDefined();

      const hrMetric = comparison.comparisons.find((m) => m.metricName.includes("Heart Rate"));
      expect(hrMetric).toBeDefined();
      expect(hrMetric?.verdict).toContain("B Lebih Rendah");

      expect(comparison.overallVerdict).toBeDefined();
    });
  });

  describe("findPersonalRecords", () => {
    it("harus mengekstrak rekor terbaik untuk kategori 5K, 10K, dan Longest Run", () => {
      const mockActivities = [
        {
          activityId: 1,
          activityName: "5K Solo TT",
          startTimeLocal: "2026-02-15",
          distance: 5050,
          duration: 1320, // 22:00
          averageHR: 168,
        },
        {
          activityId: 2,
          activityName: "5K Recovery",
          startTimeLocal: "2026-02-20",
          distance: 5020,
          duration: 1800, // 30:00
          averageHR: 135,
        },
        {
          activityId: 3,
          activityName: "Sunday Long Run",
          startTimeLocal: "2026-02-22",
          distance: 15400, // 15.4 km
          duration: 5400,
          averageHR: 146,
        },
      ];

      const records = findPersonalRecords(mockActivities);
      const pr5k = records.find((r) => r.category === "5K");
      expect(pr5k).toBeDefined();
      expect(pr5k?.activityId).toBe(1);
      expect(pr5k?.durationSeconds).toBe(1320);

      const longest = records.find((r) => r.category === "Longest Run");
      expect(longest).toBeDefined();
      expect(longest?.activityId).toBe(3);
      expect(longest?.distanceMeters).toBe(15400);
    });
  });

  describe("analyzeActivityWindow (Commit 10 TDD)", () => {
    // Zona HR Mock:
    // Z1: 110 - 132
    // Z2: 133 - 148
    // Z3: 149 - 162
    // Z4: 163 - 174
    // Z5: 175 - 220
    const mockZones = [
      { zoneNumber: 1, zoneLowBoundary: 110, zoneName: "Warm Up / Easy" },
      { zoneNumber: 2, zoneLowBoundary: 133, zoneName: "Aerobic / Norwegian Base" },
      { zoneNumber: 3, zoneLowBoundary: 149, zoneName: "Tempo / AeT" },
      { zoneNumber: 4, zoneLowBoundary: 163, zoneName: "Threshold / Sub-LT2" },
      { zoneNumber: 5, zoneLowBoundary: 175, zoneName: "Anaerobic / VO2 Max" },
    ];

    it("harus menghitung metrik jendela aktivitas dengan hasil hitung tangan yang eksak (Balke Test 12 menit = 720s)", () => {
      // 1800 detik lari total
      // Jendela analisis: detik 300 s.d. 1020 (durasi 720 detik / 12 menit)
      // 3 Segmen (masing-masing 240 detik / 4 menit):
      // - Segmen 1 (t = 300..539): speed 3.0 m/s (pace 05:33 /km), HR 140 bpm (Zone 2), Cadence 160. Dist = 720m
      // - Segmen 2 (t = 540..779): speed 3.5 m/s (pace 04:46 /km), HR 160 bpm (Zone 3), Cadence 170. Dist = 840m
      // - Segmen 3 (t = 780..1019): speed 4.0 m/s (pace 04:10 /km), HR 180 bpm (Zone 5), Cadence 180. Dist = 960m
      const stream: TelemetryPoint[] = [];
      let cumDist = 0;

      for (let t = 0; t < 1800; t++) {
        let speed = 2.5;
        let hr = 120;
        let cad = 150;

        if (t >= 300 && t < 540) {
          speed = 3.0;
          hr = 140;
          cad = 160;
        } else if (t >= 540 && t < 780) {
          speed = 3.5;
          hr = 160;
          cad = 170;
        } else if (t >= 780 && t < 1020) {
          speed = 4.0;
          hr = 180;
          cad = 180;
        }

        stream.push({
          timestamp: 1700000000000 + t * 1000,
          timeOffsetSeconds: t,
          speed,
          distanceMeters: cumDist,
          heartRate: hr,
          cadence: cad,
        });

        cumDist += speed;
      }

      const result = analyzeActivityWindow(stream, {
        activityId: 24945473206,
        startOffsetSeconds: 300,
        durationSeconds: 720,
        segments: 3,
        heartRateZones: mockZones,
      });

      // 1. Identitas Jendela & Profil Zona
      expect(result.activityId).toBe(24945473206);
      expect(result.hrZoneProfileUsed).toBe("Custom Zones");
      expect(result.window.startOffsetSeconds).toBe(300);
      expect(result.window.endOffsetSeconds).toBe(1020);
      expect(result.window.durationSeconds).toBe(720);

      // 2. Metrik Kumulatif Jendela
      // Total jarak = 720 + 840 + 960 = 2520m
      expect(result.metrics.distanceMeters).toBe(2520);
      expect(result.metrics.distanceCalculation).toBe("kumulatif");
      expect(result.metrics.averageSpeedMps).toBe(3.5);
      expect(result.metrics.averagePace).toBe("04:46 /km");
      expect(result.metrics.averageHeartRate).toBe(160);
      expect(result.metrics.maxHeartRate).toBe(180);
      expect(result.metrics.averageCadence).toBe(170);

      // 3. Distribusi Zona Heart Rate (6 Bucket: Zona 0 s.d. 5)
      // Bucket 0 (Di Bawah Z1: < 110 bpm): 0s
      // Zone 1 (110-132): 0s (0%)
      // Zone 2 (133-148): 240s (33.3%)
      // Zone 3 (149-162): 240s (33.3%)
      // Zone 4 (163-174): 0s (0%)
      // Zone 5 (175-220): 240s (33.3%)
      expect(result.timeInHrZones).toHaveLength(6);
      expect(result.timeInHrZones[0].zoneNumber).toBe(0);
      expect(result.timeInHrZones[0].zoneName).toContain("Di bawah Z1");
      expect(result.timeInHrZones[0].timeSeconds).toBe(0);

      expect(result.timeInHrZones[1].zoneNumber).toBe(1);
      expect(result.timeInHrZones[1].timeSeconds).toBe(0);

      expect(result.timeInHrZones[2].zoneNumber).toBe(2);
      expect(result.timeInHrZones[2].timeSeconds).toBe(240);
      expect(result.timeInHrZones[2].percentage).toBe(33.3);

      expect(result.timeInHrZones[3].zoneNumber).toBe(3);
      expect(result.timeInHrZones[3].timeSeconds).toBe(240);
      expect(result.timeInHrZones[3].percentage).toBe(33.3);

      expect(result.timeInHrZones[4].zoneNumber).toBe(4);
      expect(result.timeInHrZones[4].timeSeconds).toBe(0);

      expect(result.timeInHrZones[5].zoneNumber).toBe(5);
      expect(result.timeInHrZones[5].timeSeconds).toBe(240);
      expect(result.timeInHrZones[5].percentage).toBe(33.3);

      // Invarian: jumlah detik semua zona + unrecordedSeconds == durasi jendela
      expect(result.unrecordedSeconds).toBe(0);
      const sumZoneSeconds = result.timeInHrZones.reduce((sum, z) => sum + z.timeSeconds, 0);
      expect(sumZoneSeconds + result.unrecordedSeconds).toBe(720);

      // 4. Statistik Per Segmen (3 segmen @ 240 detik)
      expect(result.segments).toHaveLength(3);

      // Invarian Poin 3d: jumlah jarak segmen == jarak total jendela
      const sumSegmentDist = result.segments.reduce((sum, s) => sum + s.distanceMeters, 0);
      expect(Math.round(sumSegmentDist * 10) / 10).toBe(result.metrics.distanceMeters);

      // Segmen 1
      expect(result.segments[0].segmentIndex).toBe(1);
      expect(result.segments[0].durationSeconds).toBe(240);
      expect(result.segments[0].distanceMeters).toBe(720);
      expect(result.segments[0].averageSpeedMps).toBe(3);
      expect(result.segments[0].averagePace).toBe("05:33 /km");
      expect(result.segments[0].averageHeartRate).toBe(140);
      expect(result.segments[0].maxHeartRate).toBe(140);
      expect(result.segments[0].averageCadence).toBe(160);

      // Segmen 2
      expect(result.segments[1].segmentIndex).toBe(2);
      expect(result.segments[1].durationSeconds).toBe(240);
      expect(result.segments[1].distanceMeters).toBe(840);
      expect(result.segments[1].averageSpeedMps).toBe(3.5);
      expect(result.segments[1].averagePace).toBe("04:46 /km");
      expect(result.segments[1].averageHeartRate).toBe(160);
      expect(result.segments[1].maxHeartRate).toBe(160);
      expect(result.segments[1].averageCadence).toBe(170);

      // Segmen 3
      expect(result.segments[2].segmentIndex).toBe(3);
      expect(result.segments[2].durationSeconds).toBe(240);
      expect(result.segments[2].distanceMeters).toBe(960);
      expect(result.segments[2].averageSpeedMps).toBe(4);
      expect(result.segments[2].averagePace).toBe("04:10 /km");
      expect(result.segments[2].averageHeartRate).toBe(180);
      expect(result.segments[2].maxHeartRate).toBe(180);
      expect(result.segments[2].averageCadence).toBe(180);
    });

    it("harus memilih profil zona HR menurut sport (RUNNING) dengan fallback ke DEFAULT", () => {
      const v2Dto = [
        {
          sport: "DEFAULT",
          zone1Floor: 115,
          zone2Floor: 135,
          zone3Floor: 155,
          zone4Floor: 170,
          zone5Floor: 180,
          maxHeartRateUsed: 195,
        },
        {
          sport: "RUNNING",
          zone1Floor: 125,
          zone2Floor: 145,
          zone3Floor: 165,
          zone4Floor: 175,
          zone5Floor: 185,
          maxHeartRateUsed: 200,
        },
      ];

      const resRunning = normalizeHeartRateZones(v2Dto, "RUNNING");
      expect(resRunning.profileName).toBe("RUNNING");
      expect(resRunning.zones[1].minHr).toBe(125);
      expect(resRunning.zones[0].maxHr).toBe(124);

      // Fallback ke DEFAULT jika sport yang dicari tidak ada (misal SWIMMING)
      const resFallback = normalizeHeartRateZones(v2Dto, "SWIMMING");
      expect(resFallback.profileName).toBe("DEFAULT");
      expect(resFallback.zones[1].minHr).toBe(115);
    });

    it("harus menginterpolasi batas jendela linear saat batas waktu di antara sampel", () => {
      // 3 titik sampel: t=0 (dist=0), t=10 (dist=100m), t=20 (dist=200m)
      const stream: TelemetryPoint[] = [
        { timestamp: 1700000000000, timeOffsetSeconds: 0, distanceMeters: 0, speed: 10, heartRate: 150 },
        { timestamp: 1700000010000, timeOffsetSeconds: 10, distanceMeters: 100, speed: 10, heartRate: 150 },
        { timestamp: 1700000020000, timeOffsetSeconds: 20, distanceMeters: 200, speed: 10, heartRate: 150 },
      ];

      // Jendela dari t=5 sampai t=15 (durasi 10 detik)
      // Pada t=5: dist = 50m
      // Pada t=15: dist = 150m
      // Jarak jendela = 100m
      const result = analyzeActivityWindow(stream, {
        startOffsetSeconds: 5,
        durationSeconds: 10,
        segments: 2,
      });

      expect(result.metrics.distanceMeters).toBe(100);
      expect(result.segments[0].distanceMeters).toBe(50);
      expect(result.segments[1].distanceMeters).toBe(50);
      expect(result.segments[0].distanceMeters + result.segments[1].distanceMeters).toBe(100);
    });

    it("harus mencatat jeda rekaman ke unrecordedSeconds (bukan ke Zona 0) dan mematuhi invarian jumlah zona + unrecorded == durasi", () => {
      // Rekaman sintetis dengan jeda 5 menit (300 detik) di tengah:
      // t = 0..120: lari normal (120 detik, HR 155 bpm / Zone 3)
      // t = 120 -> 420: jeda rekaman auto-pause 5 menit (300 detik gap)
      // t = 420..600: lari normal (180 detik, HR 160 bpm / Zone 3)
      const stream: TelemetryPoint[] = [];

      for (let t = 0; t <= 120; t++) {
        stream.push({
          timestamp: 1700000000000 + t * 1000,
          timeOffsetSeconds: t,
          distanceMeters: t * 3.0,
          speed: 3.0,
          heartRate: 155,
        });
      }

      // Melompat 300 detik (5 menit jeda auto-pause)
      const distAtPause = 120 * 3.0;
      for (let t = 420; t <= 600; t++) {
        stream.push({
          timestamp: 1700000000000 + t * 1000,
          timeOffsetSeconds: t,
          distanceMeters: distAtPause + (t - 420) * 3.0,
          speed: 3.0,
          heartRate: 160,
        });
      }

      // Analisis jendela seluruh 600 detik (10 menit)
      const result = analyzeActivityWindow(stream, {
        startOffsetSeconds: 0,
        durationSeconds: 600,
        segments: 3,
        heartRateZones: mockZones,
      });

      // 1. Celah jeda 300s (dikurangi 1s sampel aktif di t=120) = 299s unrecordedSeconds
      expect(result.unrecordedSeconds).toBe(299);

      // 2. Waktu jeda TIDAK boleh masuk ke bucket Zona 0 ("Di bawah Z1 / Rest")
      const belowZ1 = result.timeInHrZones.find((z) => z.zoneNumber === 0);
      expect(belowZ1?.timeSeconds).toBe(0);

      // 3. Invarian Baru Poin 2: jumlah detik semua zona + unrecordedSeconds == durasi jendela
      const sumZoneSeconds = result.timeInHrZones.reduce((sum, z) => sum + z.timeSeconds, 0);
      expect(sumZoneSeconds + result.unrecordedSeconds).toBe(600);

      // 4. Invarian per-segmen juga harus konsisten
      const sumSegUnrecorded = result.segments.reduce((sum, s) => sum + s.unrecordedSeconds, 0);
      expect(sumSegUnrecorded).toBe(result.unrecordedSeconds);
    });

    it("harus melempar error jelas bila jendela waktu melampaui akhir durasi aktivitas (3e)", () => {
      const stream: TelemetryPoint[] = [
        { timestamp: 1700000000000, timeOffsetSeconds: 0, speed: 3.0, heartRate: 140 },
        { timestamp: 1700000060000, timeOffsetSeconds: 60, speed: 3.0, heartRate: 140 },
      ];

      // Durasi aktivitas hanya 60 detik, meminta sampai detik ke-100
      expect(() =>
        analyzeActivityWindow(stream, {
          startOffsetSeconds: 30,
          durationSeconds: 70, // end = 100 > 60
        }),
      ).toThrow("Jendela waktu melebihi akhir aktivitas: akhir jendela (detik ke-100) melampaui durasi rekaman aktivitas (detik ke-60)");
    });

    it("harus mengintegrasikan kecepatan dan menandai 'pendekatan' bila stream tidak memiliki jarak kumulatif", () => {
      // 600 detik tanpa field distanceMeters (undefined)
      // Kecepatan konstan 3.0 m/s
      // Jarak = 300 detik * 3.0 m/s = 900m
      const stream: TelemetryPoint[] = [];
      for (let t = 0; t < 600; t++) {
        stream.push({
          timestamp: 1700000000000 + t * 1000,
          timeOffsetSeconds: t,
          speed: 3.0,
          heartRate: 150,
        });
      }

      const result = analyzeActivityWindow(stream, {
        startOffsetSeconds: 100,
        durationSeconds: 300,
        segments: 2,
        heartRateZones: mockZones,
      });

      expect(result.metrics.distanceMeters).toBe(900);
      expect(result.metrics.distanceCalculation).toBe("pendekatan");
      expect(result.metrics.averagePace).toBe("05:33 /km");
      expect(result.segments[0].distanceCalculation).toBe("pendekatan");
      expect(result.segments[0].distanceMeters).toBe(450);
      expect(result.segments[1].distanceMeters).toBe(450);
    });

    it("harus melempar error bila jendela waktu berada di luar jangkauan telemetri", () => {
      const stream: TelemetryPoint[] = [
        { timestamp: 1700000000000, timeOffsetSeconds: 0, speed: 3.0, heartRate: 140 },
        { timestamp: 1700000001000, timeOffsetSeconds: 1, speed: 3.0, heartRate: 140 },
      ];

      expect(() =>
        analyzeActivityWindow(stream, {
          startOffsetSeconds: 500,
          durationSeconds: 300,
        }),
      ).toThrow("melampaui durasi rekaman aktivitas");
    });

    it("harus mencatat sampel aktif tanpa HR (undefined/0) ke unrecordedSeconds, bukan Zona 0", () => {
      const stream: TelemetryPoint[] = [];
      for (let t = 0; t <= 10; t++) {
        stream.push({
          timestamp: 1700000000000 + t * 1000,
          timeOffsetSeconds: t,
          distanceMeters: t * 3,
          speed: 3,
          heartRate: t >= 4 && t < 7 ? undefined : 150, // t=4,5,6 hilang HR (3 detik)
        });
      }

      const result = analyzeActivityWindow(stream, {
        startOffsetSeconds: 0,
        durationSeconds: 10,
        segments: 2,
        heartRateZones: mockZones,
      });

      expect(result.unrecordedSeconds).toBe(3);
      const zone0 = result.timeInHrZones.find((z) => z.zoneNumber === 0);
      expect(zone0?.timeSeconds).toBe(0);
      const sumZoneSeconds = result.timeInHrZones.reduce((sum, z) => sum + z.timeSeconds, 0);
      expect(sumZoneSeconds + result.unrecordedSeconds).toBe(10);
    });

    it("harus menolak durationSeconds <= 0 pada analyzeActivityWindow", () => {
      const stream: TelemetryPoint[] = [
        { timestamp: 1700000000000, timeOffsetSeconds: 0, speed: 3.0, heartRate: 140 },
        { timestamp: 1700000010000, timeOffsetSeconds: 10, speed: 3.0, heartRate: 140 },
      ];
      expect(() =>
        analyzeActivityWindow(stream, {
          startOffsetSeconds: 0,
          durationSeconds: 0,
        }),
      ).toThrow(/durationSeconds/i);
    });

    it("harus memproses 10.000 titik telemetri dengan 50 segmen secara akurat", () => {
      const stream: TelemetryPoint[] = Array.from({ length: 10_001 }, (_, t) => ({
        timestamp: 1700000000000 + t * 1000,
        timeOffsetSeconds: t,
        distanceMeters: t * 3.5,
        speed: 3.5,
        heartRate: 155,
        cadence: 176,
      }));

      const result = analyzeActivityWindow(stream, {
        startOffsetSeconds: 0,
        durationSeconds: 10_000,
        segments: 50,
        heartRateZones: mockZones,
      });

      expect(result.segments).toHaveLength(50);
      expect(result.metrics.distanceMeters).toBe(35_000);
      expect(result.segments[0].distanceMeters).toBe(700);
      expect(result.segments[49].distanceMeters).toBe(700);
    });
  });

  describe("findPersonalRecords Edge Cases (Fase 3)", () => {
    it("harus mengabaikan aktivitas korup dengan duration <= 0 saat memilih PR tercepat", () => {
      const records = findPersonalRecords([
        { activityId: 1, activityName: "Corrupt 5K", distance: 5000, duration: 0 },
        { activityId: 2, activityName: "Valid 5K", distance: 5020, duration: 1350 },
      ]);

      const pr5k = records.find((r) => r.category === "5K");
      expect(pr5k?.activityId).toBe(2);
      expect(pr5k?.durationSeconds).toBe(1350);
    });

    it("harus mengabaikan aktivitas korup dengan duration <= 0 saat memilih Longest Run", () => {
      const records = findPersonalRecords([
        { activityId: 10, activityName: "Corrupt Long", distance: 50_000, duration: 0 },
        { activityId: 11, activityName: "Valid Long", distance: 21_100, duration: 7800 },
      ]);

      const longest = records.find((r) => r.category === "Longest Run");
      expect(longest?.activityId).toBe(11);
      expect(longest?.distanceMeters).toBe(21_100);
    });
  });
});
