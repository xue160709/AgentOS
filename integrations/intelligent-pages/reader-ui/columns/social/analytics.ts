import { ALL_PLATFORM_IDS, PLATFORM_MAP, isPlatformId } from "./platforms";
import type {
  DailyPoint,
  DrilldownPlatformRow,
  DrilldownResult,
  FollowersData,
  ImportEntry,
  PlatformId,
  PlatformStat,
  SeriesResult,
  SortDirection,
  SortKey,
  TimeRangeDays,
} from "./types";

const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function createEmptyData(): FollowersData {
  return {
    bilibili: {},
    xhs: {},
    douyin: {},
    channels: {},
    wechat: {},
    youtube: {},
  };
}

export function isValidDateStr(value: string): boolean {
  const match = DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseDateToUtcMs(dateStr: string): number {
  const match = DATE_REGEX.exec(dateStr);
  if (!match) {
    return Number.NaN;
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function formatUtcMsToDate(utcMs: number): string {
  const dt = new Date(utcMs);
  const y = String(dt.getUTCFullYear()).padStart(4, "0");
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr: string, deltaDays: number): string {
  const ms = parseDateToUtcMs(dateStr);
  return formatUtcMsToDate(ms + deltaDays * MS_PER_DAY);
}

export function getTodayDateStr(): string {
  const now = new Date();
  const y = String(now.getFullYear()).padStart(4, "0");
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function buildDateRange(endDate: string, days: number): string[] {
  const result: string[] = [];
  const startMs = parseDateToUtcMs(endDate) - (days - 1) * MS_PER_DAY;
  for (let i = 0; i < days; i += 1) {
    result.push(formatUtcMsToDate(startMs + i * MS_PER_DAY));
  }
  return result;
}

export function isValidFollowerCount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
  );
}

export function normalizeStoredData(raw: unknown): FollowersData {
  if (raw === null || raw === undefined) {
    return createEmptyData();
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("本地存储数据格式无效，已阻止覆盖，请检查存储内容。");
  }

  const result = createEmptyData();
  const rawRecord = raw as Record<string, unknown>;

  for (const [platformKey, platformValue] of Object.entries(rawRecord)) {
    if (!isPlatformId(platformKey)) {
      throw Error("出现无法识别的平台，已停止覆盖原记录。");
    }
    if (platformValue === null || platformValue === undefined) {
      throw Error("平台数据不完整，已停止覆盖原记录。");
    }
    if (typeof platformValue !== "object" || Array.isArray(platformValue)) {
      throw new Error(`平台 ${platformKey} 的存储结构无效，已阻止加载覆盖。`);
    }
    const dateRecord = platformValue as Record<string, unknown>;
    const normalizedDates: Record<string, number> = {};
    for (const [dateKey, countVal] of Object.entries(dateRecord)) {
      if (isValidDateStr(dateKey) && isValidFollowerCount(countVal)) {
        normalizedDates[dateKey] = countVal;
      } else throw Error("记录包含无效日期或数量，已停止覆盖原记录。");
    }
    result[platformKey] = normalizedDates;
  }

  return result;
}

export function countTotalRecords(data: FollowersData): number {
  let total = 0;
  for (const id of ALL_PLATFORM_IDS) {
    total += Object.keys(data[id]).length;
  }
  return total;
}

export function hasAnyRecord(data: FollowersData): boolean {
  for (const id of ALL_PLATFORM_IDS) {
    if (Object.keys(data[id]).length > 0) {
      return true;
    }
  }
  return false;
}

export function upsertRecord(
  data: FollowersData,
  platform: PlatformId,
  date: string,
  count: number,
): FollowersData {
  return {
    ...data,
    [platform]: {
      ...data[platform],
      [date]: count,
    },
  };
}

export function deleteRecord(
  data: FollowersData,
  platform: PlatformId,
  date: string,
): FollowersData {
  const prevMap = data[platform];
  if (!Object.prototype.hasOwnProperty.call(prevMap, date)) {
    return data;
  }
  const nextMap: Record<string, number> = {};
  for (const [k, v] of Object.entries(prevMap)) {
    if (k !== date) {
      nextMap[k] = v;
    }
  }
  return {
    ...data,
    [platform]: nextMap,
  };
}

export function applyImportEntries(
  data: FollowersData,
  entries: readonly ImportEntry[],
): FollowersData {
  const next: FollowersData = {
    bilibili: { ...data.bilibili },
    xhs: { ...data.xhs },
    douyin: { ...data.douyin },
    channels: { ...data.channels },
    wechat: { ...data.wechat },
    youtube: { ...data.youtube },
  };
  for (const entry of entries) {
    next[entry.platform][entry.date] = entry.count;
  }
  return next;
}

export function getAllRecordedDates(
  data: FollowersData,
  platforms: readonly PlatformId[],
): string[] {
  const dateSet = new Set<string>();
  for (const id of platforms) {
    for (const date of Object.keys(data[id])) {
      dateSet.add(date);
    }
  }
  return Array.from(dateSet).sort();
}

export function getLatestDateForPlatforms(
  data: FollowersData,
  platforms: readonly PlatformId[],
): string | null {
  let latest: string | null = null;
  for (const id of platforms) {
    for (const date of Object.keys(data[id])) {
      if (latest === null || date > latest) {
        latest = date;
      }
    }
  }
  return latest;
}

function getCompleteTotalOnDate(
  data: FollowersData,
  activePlatforms: readonly PlatformId[],
  date: string,
): number | null {
  if (activePlatforms.length === 0) {
    return null;
  }
  let sum = 0;
  for (const id of activePlatforms) {
    const val = data[id][date];
    if (val === undefined) {
      return null;
    }
    sum += val;
  }
  return sum;
}

export function computeSeries(
  data: FollowersData,
  selectedPlatforms: readonly PlatformId[],
  rangeDays: TimeRangeDays,
): SeriesResult {
  const activePlatforms = selectedPlatforms.filter(
    (id) => Object.keys(data[id]).length > 0,
  );
  const latestRecorded = getLatestDateForPlatforms(data, activePlatforms);
  const windowEnd = latestRecorded ?? getTodayDateStr();
  const dates = buildDateRange(windowEnd, rangeDays);
  const windowStart = dates[0] ?? windowEnd;

  const points: DailyPoint[] = dates.map((date) => {
    const perPlatform: Partial<Record<PlatformId, number>> = {};
    const presentPlatforms: PlatformId[] = [];
    const missingActivePlatforms: PlatformId[] = [];

    for (const id of selectedPlatforms) {
      const val = data[id][date];
      if (val !== undefined) {
        perPlatform[id] = val;
        presentPlatforms.push(id);
      }
    }

    for (const id of activePlatforms) {
      if (data[id][date] === undefined) {
        missingActivePlatforms.push(id);
      }
    }

    const isComplete =
      activePlatforms.length > 0 && missingActivePlatforms.length === 0;

    let total: number | null = null;
    if (isComplete) {
      let sum = 0;
      for (const id of activePlatforms) {
        sum += data[id][date] ?? 0;
      }
      total = sum;
    }

    let dailyDelta: number | null = null;
    let dailyGrowthRate: number | null = null;
    if (total !== null) {
      const prevDate = addDays(date, -1);
      const prevTotal = getCompleteTotalOnDate(data, activePlatforms, prevDate);
      if (prevTotal !== null) {
        dailyDelta = total - prevTotal;
        dailyGrowthRate = prevTotal > 0 ? (dailyDelta / prevTotal) * 100 : null;
      }
    }

    return {
      date,
      perPlatform,
      presentPlatforms,
      missingActivePlatforms,
      isComplete,
      total,
      dailyDelta,
      dailyGrowthRate,
    };
  });

  const completePoints = points.filter(
    (pt): pt is DailyPoint & { readonly total: number } => pt.total !== null,
  );
  const firstComplete = completePoints[0] ?? null;
  const lastComplete = completePoints[completePoints.length - 1] ?? null;

  let netChange: number | null = null;
  let growthRate: number | null = null;
  if (
    firstComplete !== null &&
    lastComplete !== null &&
    completePoints.length >= 2
  ) {
    netChange = lastComplete.total - firstComplete.total;
    growthRate =
      firstComplete.total > 0 ? (netChange / firstComplete.total) * 100 : null;
  }

  return {
    activePlatforms,
    windowStart,
    windowEnd,
    dates,
    points,
    summary: {
      latestTotal: lastComplete ? lastComplete.total : null,
      latestCompleteDate: lastComplete ? lastComplete.date : null,
      earliestCompleteDate: firstComplete ? firstComplete.date : null,
      netChange,
      growthRate,
      completeDays: completePoints.length,
      missingDays: dates.length - completePoints.length,
    },
  };
}

export function computePlatformStats(
  data: FollowersData,
  platforms: readonly PlatformId[],
  windowStart: string,
  windowEnd: string,
  rangeDays: number,
): PlatformStat[] {
  return platforms.map((platformId) => {
    const meta = PLATFORM_MAP[platformId];
    const records = data[platformId];
    const allDates = Object.keys(records).sort();
    const inWindowDates = allDates.filter(
      (d) => d >= windowStart && d <= windowEnd,
    );

    const firstDate = inWindowDates[0] ?? null;
    const lastDate = inWindowDates[inWindowDates.length - 1] ?? null;
    const windowFirstCount =
      firstDate !== null ? (records[firstDate] ?? null) : null;
    const latestInWindowCount =
      lastDate !== null ? (records[lastDate] ?? null) : null;

    let netChange: number | null = null;
    let growthRate: number | null = null;
    if (
      inWindowDates.length >= 2 &&
      windowFirstCount !== null &&
      latestInWindowCount !== null
    ) {
      netChange = latestInWindowCount - windowFirstCount;
      growthRate =
        windowFirstCount > 0 ? (netChange / windowFirstCount) * 100 : null;
    }

    return {
      platformId,
      name: meta.name,
      color: meta.color,
      latestCount: latestInWindowCount,
      latestDate: lastDate,
      windowFirstCount,
      windowFirstDate: firstDate,
      netChange,
      growthRate,
      snapshotDays: inWindowDates.length,
      missingDays: Math.max(0, rangeDays - inWindowDates.length),
      totalSnapshots: allDates.length,
    };
  });
}

function compareNullableNumber(
  a: number | null,
  b: number | null,
  dir: SortDirection,
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return dir === "asc" ? a - b : b - a;
}

function compareNullableString(
  a: string | null,
  b: string | null,
  dir: SortDirection,
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  const diff = a.localeCompare(b, "zh-CN");
  return dir === "asc" ? diff : -diff;
}

export function sortPlatformStats(
  stats: readonly PlatformStat[],
  key: SortKey,
  dir: SortDirection,
): PlatformStat[] {
  const copy = [...stats];
  copy.sort((a, b) => {
    switch (key) {
      case "name":
        return compareNullableString(a.name, b.name, dir);
      case "latestCount":
        return compareNullableNumber(a.latestCount, b.latestCount, dir);
      case "netChange":
        return compareNullableNumber(a.netChange, b.netChange, dir);
      case "growthRate":
        return compareNullableNumber(a.growthRate, b.growthRate, dir);
      case "snapshotDays":
        return compareNullableNumber(a.snapshotDays, b.snapshotDays, dir);
      case "missingDays":
        return compareNullableNumber(a.missingDays, b.missingDays, dir);
      case "latestDate":
        return compareNullableString(a.latestDate, b.latestDate, dir);
    }
  });
  return copy;
}

export function computeDrilldown(
  data: FollowersData,
  selectedPlatforms: readonly PlatformId[],
  date: string,
): DrilldownResult {
  const prevDate = addDays(date, -1);
  const activePlatforms = selectedPlatforms.filter(
    (id) => Object.keys(data[id]).length > 0,
  );
  const activeSet = new Set<PlatformId>(activePlatforms);

  const missingActivePlatforms: PlatformId[] = [];
  let presentCount = 0;

  const rows: DrilldownPlatformRow[] = selectedPlatforms.map((platformId) => {
    const meta = PLATFORM_MAP[platformId];
    const isTracked = activeSet.has(platformId);
    const countVal = data[platformId][date];
    const prevVal = data[platformId][prevDate];
    const count = countVal !== undefined ? countVal : null;
    const prevCount = prevVal !== undefined ? prevVal : null;

    if (count !== null) {
      presentCount += 1;
    } else if (isTracked) {
      missingActivePlatforms.push(platformId);
    }

    let delta: number | null = null;
    let growthRate: number | null = null;
    if (count !== null && prevCount !== null) {
      delta = count - prevCount;
      growthRate = prevCount > 0 ? (delta / prevCount) * 100 : null;
    }

    return {
      platformId,
      name: meta.name,
      color: meta.color,
      count,
      prevDate,
      prevCount,
      delta,
      growthRate,
      isTracked,
    };
  });

  const isComplete =
    activePlatforms.length > 0 && missingActivePlatforms.length === 0;
  const total = getCompleteTotalOnDate(data, activePlatforms, date);
  const prevTotal = getCompleteTotalOnDate(data, activePlatforms, prevDate);

  let totalDelta: number | null = null;
  let totalGrowthRate: number | null = null;
  if (total !== null && prevTotal !== null) {
    totalDelta = total - prevTotal;
    totalGrowthRate = prevTotal > 0 ? (totalDelta / prevTotal) * 100 : null;
  }

  return {
    date,
    prevDate,
    total,
    prevTotal,
    totalDelta,
    totalGrowthRate,
    isComplete,
    presentCount,
    activeCount: activePlatforms.length,
    missingActivePlatforms,
    rows,
  };
}

const NUMBER_FORMATTER = new Intl.NumberFormat("zh-CN");

export function formatCount(value: number | null): string {
  if (value === null) {
    return "—";
  }
  return NUMBER_FORMATTER.format(value);
}

export function formatCompactCount(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 100_000_000) {
    return `${(value / 100_000_000).toFixed(1)}亿`;
  }
  if (abs >= 10_000) {
    return `${(value / 10_000).toFixed(1)}万`;
  }
  return NUMBER_FORMATTER.format(value);
}

export function formatSignedDelta(value: number | null): string {
  if (value === null) {
    return "—";
  }
  if (value > 0) {
    return `+${NUMBER_FORMATTER.format(value)}`;
  }
  return NUMBER_FORMATTER.format(value);
}

export function formatRate(value: number | null): string {
  if (value === null) {
    return "—";
  }
  const fixed = value.toFixed(2);
  if (value > 0) {
    return `+${fixed}%`;
  }
  return `${fixed}%`;
}

export function formatShortDate(dateStr: string): string {
  return dateStr.slice(5);
}
