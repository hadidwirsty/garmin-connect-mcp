/**
 * Modul normalisasi zona detak jantung Garmin Connect (v2 DTO & custom array).
 */

export interface NormalizedHrZone {
  zoneNumber: number;
  minHr: number;
  maxHr: number;
  zoneName: string;
}

export interface NormalizedHrZonesResult {
  profileName: string;
  zones: NormalizedHrZone[];
}

/**
 * Menormalkan data zona detak jantung menjadi NormalizedHrZonesResult.
 * Memprioritaskan sport aktivitas (misal RUNNING), dengan fallback ke DEFAULT, lalu profil pertama.
 */
export function normalizeHeartRateZones(
  zonesData: unknown,
  preferredSport = "RUNNING",
): NormalizedHrZonesResult {
  const fallbackResult: NormalizedHrZonesResult = {
    profileName: "Standard Fallback Profile",
    zones: [
      { zoneNumber: 0, minHr: 0, maxHr: 109, zoneName: "Di bawah Z1 / Rest" },
      { zoneNumber: 1, minHr: 110, maxHr: 130, zoneName: "Warm Up / Easy (Z1)" },
      { zoneNumber: 2, minHr: 131, maxHr: 150, zoneName: "Aerobic / Base (Z2)" },
      { zoneNumber: 3, minHr: 151, maxHr: 165, zoneName: "Tempo (Z3)" },
      { zoneNumber: 4, minHr: 166, maxHr: 179, zoneName: "Threshold (Z4)" },
      { zoneNumber: 5, minHr: 180, maxHr: 220, zoneName: "Maximum / VO2 Max (Z5)" },
    ],
  };

  if (!zonesData || !Array.isArray(zonesData) || zonesData.length === 0) {
    return fallbackResult;
  }

  const first = zonesData[0];

  // Format A: Garmin v2 DTO ({ zone1Floor, zone2Floor, ..., sport })
  if (first && typeof first === "object" && "zone1Floor" in first) {
    const typedList = zonesData as Array<Record<string, unknown>>;
    const runningItem = typedList.find((z) => z.sport === preferredSport);
    const defaultItem = typedList.find((z) => z.sport === "DEFAULT");
    const selectedItem = runningItem ?? defaultItem ?? first;

    const profileName = (selectedItem.sport as string) || "Garmin User Profile";
    const z1Floor = (selectedItem.zone1Floor as number) || 120;
    const z2Floor = (selectedItem.zone2Floor as number) || 140;
    const z3Floor = (selectedItem.zone3Floor as number) || 160;
    const z4Floor = (selectedItem.zone4Floor as number) || 175;
    const z5Floor = (selectedItem.zone5Floor as number) || 185;
    const maxHr = (selectedItem.maxHeartRateUsed as number) || 220;

    return {
      profileName,
      zones: [
        { zoneNumber: 0, minHr: 0, maxHr: Math.max(0, z1Floor - 1), zoneName: "Di bawah Z1 / Rest" },
        { zoneNumber: 1, minHr: z1Floor, maxHr: z2Floor - 1, zoneName: "Warm Up / Easy (Z1)" },
        { zoneNumber: 2, minHr: z2Floor, maxHr: z3Floor - 1, zoneName: "Aerobic / Base (Z2)" },
        { zoneNumber: 3, minHr: z3Floor, maxHr: z4Floor - 1, zoneName: "Tempo (Z3)" },
        { zoneNumber: 4, minHr: z4Floor, maxHr: z5Floor - 1, zoneName: "Threshold (Z4)" },
        { zoneNumber: 5, minHr: z5Floor, maxHr, zoneName: "Maximum / VO2 Max (Z5)" },
      ],
    };
  }

  // Format B: Array of { zoneNumber, zoneLowBoundary, zoneName }
  if (first && typeof first === "object" && "zoneLowBoundary" in first) {
    const typedList = (zonesData as Array<Record<string, unknown>>).map((z) => ({
      zoneNumber: Number(z.zoneNumber ?? 0),
      zoneLowBoundary: Number(z.zoneLowBoundary ?? 0),
      zoneName: String(z.zoneName ?? `Zone ${z.zoneNumber}`),
    }));

    const sorted = [...typedList].sort((a, b) => a.zoneNumber - b.zoneNumber);
    const z1Low = sorted[0]?.zoneLowBoundary ?? 110;

    const mappedZones: NormalizedHrZone[] = [
      { zoneNumber: 0, minHr: 0, maxHr: Math.max(0, z1Low - 1), zoneName: "Di bawah Z1 / Rest" },
    ];

    sorted.forEach((z, idx) => {
      const next = sorted[idx + 1];
      const maxHr = next ? next.zoneLowBoundary - 1 : 220;
      mappedZones.push({
        zoneNumber: z.zoneNumber,
        minHr: z.zoneLowBoundary,
        maxHr,
        zoneName: z.zoneName,
      });
    });

    return {
      profileName: "Custom Zones",
      zones: mappedZones,
    };
  }

  return fallbackResult;
}
