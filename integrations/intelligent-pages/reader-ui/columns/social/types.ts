export type PlatformId =
  | "bilibili"
  | "xhs"
  | "douyin"
  | "channels"
  | "wechat"
  | "youtube";

export interface PlatformMeta {
  readonly id: PlatformId;
  readonly name: string;
  readonly color: string;
  readonly aliases: readonly string[];
}

export type FollowersData = Record<PlatformId, Record<string, number>>;

export type TimeRangeDays = 7 | 30 | 90;

export type ChartViewMode = "combo" | "line" | "bar";

export type SortKey =
  | "name"
  | "latestCount"
  | "netChange"
  | "growthRate"
  | "snapshotDays"
  | "missingDays"
  | "latestDate";

export type SortDirection = "asc" | "desc";

export interface DailyPoint {
  readonly date: string;
  readonly perPlatform: Partial<Record<PlatformId, number>>;
  readonly presentPlatforms: readonly PlatformId[];
  readonly missingActivePlatforms: readonly PlatformId[];
  readonly isComplete: boolean;
  readonly total: number | null;
  readonly dailyDelta: number | null;
  readonly dailyGrowthRate: number | null;
}

export interface SeriesSummary {
  readonly latestTotal: number | null;
  readonly latestCompleteDate: string | null;
  readonly earliestCompleteDate: string | null;
  readonly netChange: number | null;
  readonly growthRate: number | null;
  readonly completeDays: number;
  readonly missingDays: number;
}

export interface SeriesResult {
  readonly activePlatforms: readonly PlatformId[];
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly dates: readonly string[];
  readonly points: readonly DailyPoint[];
  readonly summary: SeriesSummary;
}

export interface PlatformStat {
  readonly platformId: PlatformId;
  readonly name: string;
  readonly color: string;
  readonly latestCount: number | null;
  readonly latestDate: string | null;
  readonly windowFirstCount: number | null;
  readonly windowFirstDate: string | null;
  readonly netChange: number | null;
  readonly growthRate: number | null;
  readonly snapshotDays: number;
  readonly missingDays: number;
  readonly totalSnapshots: number;
}

export interface DrilldownPlatformRow {
  readonly platformId: PlatformId;
  readonly name: string;
  readonly color: string;
  readonly count: number | null;
  readonly prevDate: string;
  readonly prevCount: number | null;
  readonly delta: number | null;
  readonly growthRate: number | null;
  readonly isTracked: boolean;
}

export interface DrilldownResult {
  readonly date: string;
  readonly prevDate: string;
  readonly total: number | null;
  readonly prevTotal: number | null;
  readonly totalDelta: number | null;
  readonly totalGrowthRate: number | null;
  readonly isComplete: boolean;
  readonly presentCount: number;
  readonly activeCount: number;
  readonly missingActivePlatforms: readonly PlatformId[];
  readonly rows: readonly DrilldownPlatformRow[];
}

export interface ImportEntry {
  readonly lineNumber: number;
  readonly date: string;
  readonly platform: PlatformId;
  readonly count: number;
}

export interface ImportRowError {
  readonly lineNumber: number;
  readonly rawLine: string;
  readonly message: string;
}

export interface ImportParseResult {
  readonly delimiter: "csv" | "tsv";
  readonly hasHeader: boolean;
  readonly totalDataRows: number;
  readonly entries: readonly ImportEntry[];
  readonly errors: readonly ImportRowError[];
  readonly newCount: number;
  readonly overwriteCount: number;
  readonly inBatchDuplicateCount: number;
}

export interface FeedbackMessage {
  readonly kind: "success" | "error" | "info";
  readonly text: string;
}
