import { useShelf } from '../../../writing-ui/agentos/ui/links/store'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import { PublicationPanel, publishedRows } from './PublicationPanel'
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { checkedCall, useReaderHost } from "../../host";
import {
  addDays,
  applyImportEntries,
  computeDrilldown,
  computePlatformStats,
  computeSeries,
  countTotalRecords,
  createEmptyData,
  deleteRecord,
  formatCount,
  formatRate,
  formatSignedDelta,
  getAllRecordedDates,
  getTodayDateStr,
  hasAnyRecord,
  isValidDateStr,
  normalizeStoredData,
  sortPlatformStats,
  upsertRecord,
} from "./analytics";
import { CSV_TEMPLATE, exportToCsv, exportFollowerFile } from "./csv";
import { DataEntryModal } from "./DataEntryModal";
import type { EntryModalTab } from "./DataEntryModal";
import {
  ALL_PLATFORM_IDS,
  PLATFORMS,
  PLATFORM_MAP,
  STORAGE_KEY,
  resolvePlatformId,
} from "./platforms";
import { TrendChart } from "./TrendChart";
import type {
  ChartViewMode,
  FeedbackMessage,
  FollowersData,
  ImportEntry,
  PlatformId,
  SortDirection,
  SortKey,
  TimeRangeDays,
} from "./types";
import "./Followers.css";

export interface FollowersProps {
  readonly url: URL;
}

const RANGE_OPTIONS: readonly TimeRangeDays[] = [7, 30, 90];

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }
  return "发生未知错误，请稍后重试。";
}

function parseUrlDefaults(url: URL): {
  readonly platforms: readonly PlatformId[];
  readonly range: TimeRangeDays;
  readonly date: string | null;
} {
  const platformParam = url.searchParams.get("platform");
  let platforms: readonly PlatformId[] = ALL_PLATFORM_IDS;
  if (platformParam !== null && platformParam.trim().length > 0) {
    const parsed = platformParam
      .split(",")
      .map((part) => resolvePlatformId(part))
      .filter((id): id is PlatformId => id !== null);
    if (parsed.length > 0) {
      platforms = Array.from(new Set(parsed));
    }
  }

  const rangeParam = url.searchParams.get("range");
  let range: TimeRangeDays = 30;
  if (rangeParam === "7") {
    range = 7;
  } else if (rangeParam === "30") {
    range = 30;
  } else if (rangeParam === "90") {
    range = 90;
  }

  const dateParam = url.searchParams.get("date");
  const date =
    dateParam !== null && isValidDateStr(dateParam) ? dateParam : null;

  return { platforms, range, date };
}

export default function Followers({ url }: FollowersProps): ReactElement {
  const host = useReaderHost();
  const { call, sourceSelector } = host;
  const sharedDesk = "sharedDesk" in host && host.sharedDesk===true;
  const [exporting, setExporting] = useState(false);
  const {posts} = useShelf();
  const nav = useReaderNavigation();
  const focus = url.searchParams.get("post") || "";
  const loadingId = useRef(0);
  const saving = useRef(false);
  const [deleting, requestDelete] = useState("");
  const urlDefaults = useMemo(() => parseUrlDefaults(url), [url]);
  const [postDay, setPostDay] = useState(urlDefaults.date || "");

  const [data, setData] = useState<FollowersData>(createEmptyData);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);

  const [selectedPlatforms, setSelectedPlatforms] = useState<
    readonly PlatformId[]
  >(urlDefaults.platforms);
  const [rangeDays, setRangeDays] = useState<TimeRangeDays>(urlDefaults.range);
  const [chartView, setChartView] = useState<ChartViewMode>("combo");
  const [selectedDate, setSelectedDate] = useState<string>(
    urlDefaults.date ?? getTodayDateStr(),
  );

  const [sortKey, setSortKey] = useState<SortKey>("latestCount");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [modalTab, setModalTab] = useState<EntryModalTab>("manual");
  const [modalInitDate, setModalInitDate] = useState<string>(getTodayDateStr());
  const [modalInitPlatform, setModalInitPlatform] =
    useState<PlatformId>("bilibili");

  const loadData = useCallback(async (): Promise<void> => {
    const sequence = ++loadingId.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const raw: unknown = await checkedCall(call, "get", STORAGE_KEY);
      if (sequence !== loadingId.current) return;
      const normalized = normalizeStoredData(raw);
      setData(normalized);
      const allDates = getAllRecordedDates(normalized, ALL_PLATFORM_IDS);
      const latest = allDates[allDates.length - 1];
      if (latest !== undefined && urlDefaults.date === null) {
        setSelectedDate(latest);
      }
    } catch (err: unknown) {
      if (sequence !== loadingId.current) return;
      const msg = formatErrorMessage(err);
      setLoadError(msg);
      setFeedback({
        kind: "error",
        text: `加载粉丝数据失败：${msg}`,
      });
    } finally {
      if (sequence === loadingId.current) setIsLoading(false);
    }
  }, [call, urlDefaults.date]);

  useEffect(() => {
    void loadData();
    return () => {++loadingId.current};
  }, [loadData]);

  const persistData = useCallback(
    async (
      nextData: FollowersData,
      successText: string,
    ): Promise<boolean> => {
      if (loadError !== null) {
        setFeedback({
          kind: "error",
          text: "当前数据加载失败，为避免覆盖已有记录已禁止保存，请先重试加载。",
        });
        return false;
      }
      if (saving.current || isLoading) return false;
      saving.current = true;
      setIsSaving(true);
      try {
        // 防止在旧打开页直接覆盖刚导入的其他记录，重新读取后由用户确认再改。
        const latest = normalizeStoredData(await checkedCall(call, "get", STORAGE_KEY));
        if (JSON.stringify(data) !== JSON.stringify(latest)) {
          setLoadError("其他页面已更新记录，请重新加载后再保存。");
          return false;
        }
        await checkedCall(call, "set", STORAGE_KEY, nextData);
        setData(nextData);
        setFeedback({ kind: "success", text: successText });
        return true;
      } catch (err: unknown) {
        setFeedback({
          kind: "error",
          text: `保存失败，已有记录未被覆盖：${formatErrorMessage(err)}`,
        });
        return false;
      } finally {
        saving.current = false;
        setIsSaving(false);
      }
    },
    [call, loadError, data, isLoading],
  );

  const handleCopyTemplate = useCallback(async (): Promise<void> => {
    try {
      await checkedCall(call, "copy", { text: CSV_TEMPLATE });
      setFeedback({
        kind: "success",
        text: "已复制包含六个平台的 CSV 导入模板。",
      });
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: `复制模板失败：${formatErrorMessage(err)}`,
      });
    }
  }, [call]);

  const handleExportCsv = useCallback(async (): Promise<void> => {
    const { csv, rowCount } = exportToCsv(data, selectedPlatforms);
    if (rowCount === 0) {
      setFeedback({
        kind: "info",
        text: "当前筛选范围内暂无可导出的粉丝记录。",
      });
      return;
    }
    try {
      await checkedCall(call, "copy", { text: csv });
      const scopeLabel =
        selectedPlatforms.length === ALL_PLATFORM_IDS.length
          ? "全部平台"
          : selectedPlatforms.map((id) => PLATFORM_MAP[id].name).join("、");
      setFeedback({
        kind: "success",
        text: `已复制 ${rowCount} 条记录的 CSV（范围：${scopeLabel}）。`,
      });
    } catch (err: unknown) {
      setFeedback({
        kind: "error",
        text: `复制 CSV 失败：${formatErrorMessage(err)}`,
      });
    }
  }, [call, data, selectedPlatforms]);

  async function download(title:"粉丝模板"|"粉丝记录") {
    if (exporting) return
    setExporting(true)
    try {
      const result = await exportFollowerFile(call,title,data,selectedPlatforms)
      if (result.status==="empty") setFeedback({kind:"info",text:"当前选择的平台没有记录可导出。"})
      else if (result.status==="canceled") setFeedback({kind:"info",text:"已取消导出。"})
      else setFeedback({kind:"success",text:title==="粉丝模板" ? "已下载粉丝模板。" : "已导出所选平台的 "+result.rowCount+" 条记录。"})
    } catch (error) {
      setFeedback({kind:"error",text:"导出失败。"+formatErrorMessage(error)})
    } finally {setExporting(false)}
  }

  const handleManualSubmit = useCallback(
    async (
      date: string,
      platform: PlatformId,
      count: number,
    ): Promise<boolean> => {
      const existed = Object.prototype.hasOwnProperty.call(
        data[platform],
        date,
      );
      const nextData = upsertRecord(data, platform, date, count);
      const ok = await persistData(
        nextData,
        `${existed ? "已覆盖" : "已新增"} ${PLATFORM_MAP[platform].name} 在 ${date} 的粉丝快照（${formatCount(count)}）。`,
      );
      if (ok) {
        setSelectedDate(date);
      }
      return ok;
    },
    [data, persistData],
  );

  const handleImportSubmit = useCallback(
    async (entries: readonly ImportEntry[]): Promise<boolean> => {
      const nextData = applyImportEntries(data, entries);
      const ok = await persistData(
        nextData,
        `成功导入 ${entries.length} 条粉丝快照记录。`,
      );
      if (ok) {
        let latestImported: string | null = null;
        for (const entry of entries) {
          if (latestImported === null || entry.date > latestImported) {
            latestImported = entry.date;
          }
        }
        if (latestImported !== null) {
          setSelectedDate(latestImported);
        }
      }
      return ok;
    },
    [data, persistData],
  );

  const handleDeleteSnapshot = useCallback(
    async (platform: PlatformId, date: string): Promise<void> => {
      const nextData = deleteRecord(data, platform, date);
      await persistData(
        nextData,
        `已删除 ${PLATFORM_MAP[platform].name} 在 ${date} 的快照记录。`,
      );
    },
    [data, persistData],
  );

  const openModal = useCallback(
    (
      tab: EntryModalTab,
      initDate?: string | undefined,
      initPlatform?: PlatformId | undefined,
    ): void => {
      setModalTab(tab);
      setModalInitDate(initDate ?? selectedDate);
      setModalInitPlatform(
        initPlatform ?? selectedPlatforms[0] ?? "bilibili",
      );
      setModalOpen(true);
    },
    [selectedDate, selectedPlatforms],
  );

  const togglePlatform = useCallback((id: PlatformId): void => {
    setSelectedPlatforms((prev) => {
      const isAll = prev.length === ALL_PLATFORM_IDS.length;
      if (isAll) {
        return [id];
      }
      if (prev.includes(id)) {
        const next = prev.filter((item) => item !== id);
        return next.length === 0 ? ALL_PLATFORM_IDS : next;
      }
      const next = ALL_PLATFORM_IDS.filter(
        (pid) => pid === id || prev.includes(pid),
      );
      return next;
    });
  }, []);

  const handleSortClick = useCallback(
    (nextKey: SortKey): void => {
      if (sortKey === nextKey) {
        setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(nextKey);
        setSortDir(nextKey === "name" ? "asc" : "desc");
      }
    },
    [sortKey],
  );

  const anyRecord = useMemo(() => hasAnyRecord(data), [data]);
  const totalRecordsCount = useMemo(() => countTotalRecords(data), [data]);

  const series = useMemo(
    () => computeSeries(data, selectedPlatforms, rangeDays),
    [data, rangeDays, selectedPlatforms],
  );

  const platformStats = useMemo(() => {
    const rawStats = computePlatformStats(
      data,
      selectedPlatforms,
      series.windowStart,
      series.windowEnd,
      rangeDays,
    );
    return sortPlatformStats(rawStats, sortKey, sortDir);
  }, [
    data,
    rangeDays,
    selectedPlatforms,
    series.windowEnd,
    series.windowStart,
    sortDir,
    sortKey,
  ]);

  const drilldown = useMemo(
    () => computeDrilldown(data, selectedPlatforms, selectedDate),
    [data, selectedDate, selectedPlatforms],
  );

  const recordedDatesInSelection = useMemo(
    () => getAllRecordedDates(data, selectedPlatforms),
    [data, selectedPlatforms],
  );

  const isAllSelected = selectedPlatforms.length === ALL_PLATFORM_IDS.length;
  const chartAccentColor =
    selectedPlatforms.length === 1 && selectedPlatforms[0] !== undefined
      ? PLATFORM_MAP[selectedPlatforms[0]].color
      : "#2563eb";

  const visiblePosts = publishedRows(posts, selectedPlatforms, focus, postDay);
  const markedDays = new Set(publishedRows(posts, selectedPlatforms, '', '').map(row => row.day));
  const selectDay = (day: string) => {
    setSelectedDate(day);
    requestDelete("");
    setPostDay(day);
    if (focus) nav.replace('/followers?date=' + day);
  };
  const publicationPanel = (
    <PublicationPanel key={focus + ':' + postDay} rows={visiblePosts} data={data} focus={focus} day={postDay}
      reset={() => {
        setSelectedPlatforms(ALL_PLATFORM_IDS);
        setPostDay('');
        if (focus || url.searchParams.has('date')) nav.replace('/followers');
      }}/>
  );
  const renderSortIndicator = (key: SortKey): string => {
    if (sortKey !== key) {
      return "↕";
    }
    return sortDir === "asc" ? "↑" : "↓";
  };

  return (
    <div className="ag-social-fl">
      {sourceSelector}
      <header className="ag-social-fl__header">
        <div className="ag-social-fl__title-group">
          <h1 className="ag-social-fl__title">粉丝看板</h1>
          <p className="ag-social-fl__subtitle">
            {isLoading
              ? "正在读取本地快照记录..."
              : anyRecord
                ? `共 ${totalRecordsCount} 条快照 · 当前窗口 ${series.windowStart} 至 ${series.windowEnd}`
                : "支持 B站、小红书、抖音、视频号、公众号、YouTube 六平台每日粉丝追踪"}
          </p>
          <p className="ag-social-fl__subtitle">粉丝快照仅存于本项目。{sharedDesk ? "已关联项目可查看共享书桌中的发布登记和反馈。" : "发布登记从本项目的书桌读取。"}</p>
        </div>

        <div className="ag-social-fl__actions">
          <button
            type="button"
            className="ag-social-fl__btn ag-social-fl__btn--primary"
            onClick={() => openModal("manual")}
            disabled={isLoading || loadError !== null || isSaving}
          >
            手动填报
          </button>
          <button
            type="button"
            className="ag-social-fl__btn"
            onClick={() => openModal("import")}
            disabled={isLoading || loadError !== null || isSaving}
          >
            导入 CSV/TSV
          </button>
          <button
            type="button"
            className="ag-social-fl__btn"
            onClick={() => {
              void handleCopyTemplate();
            }}
            disabled={isSaving}
          >
            复制模板
          </button>
          <button
            type="button"
            className="ag-social-fl__btn"
            onClick={() => {
              void handleExportCsv();
            }}
            disabled={isLoading || !anyRecord || isSaving}
          >
            复制 CSV
          </button>
          <button type="button" className="ag-social-fl__btn" disabled={exporting}
            onClick={()=>void download("粉丝模板")}>下载粉丝模板</button>
          <button type="button" className="ag-social-fl__btn"
            disabled={exporting || isLoading || !!loadError || !anyRecord || isSaving}
            onClick={()=>void download("粉丝记录")}>导出粉丝记录</button>
        </div>
      </header>

      {feedback !== null && (
        <div
          className={`ag-social-fl__feedback ag-social-fl__feedback--${feedback.kind}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm"
            onClick={() => setFeedback(null)}
          >
            关闭
          </button>
        </div>
      )}

      {!isLoading && (focus || !anyRecord || loadError !== null) && publicationPanel}
      {isLoading ? (
        <div className="ag-social-fl__state-card">
          <h2 className="ag-social-fl__state-title">正在加载粉丝数据</h2>
          <p className="ag-social-fl__state-desc">
            正在从本地持久化存储读取记录，请稍候...
          </p>
        </div>
      ) : loadError !== null ? (
        <div className="ag-social-fl__state-card">
          <h2 className="ag-social-fl__state-title">无法加载已有粉丝记录</h2>
          <p className="ag-social-fl__state-desc">
            {loadError}。为防止覆盖已有数据，写入操作已暂停，请重试加载。
          </p>
          <div className="ag-social-fl__state-actions">
            <button
              type="button"
              className="ag-social-fl__btn ag-social-fl__btn--primary"
              onClick={() => {
                void loadData();
              }}
            >
              重新加载
            </button>
          </div>
        </div>
      ) : !anyRecord ? (
        <div className="ag-social-fl__state-card">
          <h2 className="ag-social-fl__state-title">暂无粉丝快照数据</h2>
          <p className="ag-social-fl__state-desc">
            当前没有任何平台的粉丝记录。你可以批量导入原应用导出的 CSV 或 TSV，也可以手动填报各平台每天的粉丝总数。缺失日期保留断点。
          </p>
          <div className="ag-social-fl__state-actions">
            <button
              type="button"
              className="ag-social-fl__btn ag-social-fl__btn--primary"
              onClick={() => openModal("import")}
            >
              导入 CSV / TSV
            </button>
            <button
              type="button"
              className="ag-social-fl__btn"
              onClick={() => openModal("manual")}
            >
              手动填报一条
            </button>
            <button
              type="button"
              className="ag-social-fl__btn"
              onClick={() => {
                void handleCopyTemplate();
              }}
            >
              复制导入模板
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Filter & Range Toolbar */}
          <section className="ag-social-fl__toolbar" aria-label="筛选条件">
            <div className="ag-social-fl__filter-group">
              <button
                type="button"
                className={`ag-social-fl__chip ${isAllSelected ? "ag-social-fl__chip--active" : ""}`}
                onClick={() => setSelectedPlatforms(ALL_PLATFORM_IDS)}
              >
                全部平台
              </button>
              {PLATFORMS.map((meta) => {
                const active = !isAllSelected && selectedPlatforms.includes(meta.id);
                const recordNum = Object.keys(data[meta.id]).length;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    className={`ag-social-fl__chip ${active ? "ag-social-fl__chip--active" : ""}`}
                    onClick={() => togglePlatform(meta.id)}
                  >
                    <span
                      className="ag-social-fl__dot"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span>{meta.name}</span>
                    <span className="ag-social-fl__chip-count">
                      {recordNum}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="ag-social-fl__segmented" role="group" aria-label="时间范围">
              {RANGE_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  className={`ag-social-fl__seg-btn ${rangeDays === days ? "ag-social-fl__seg-btn--active" : ""}`}
                  onClick={() => setRangeDays(days)}
                >
                  {days}天
                </button>
              ))}
            </div>
          </section>

          {!focus && series.activePlatforms.length === 0 && publicationPanel}
          {series.activePlatforms.length === 0 ? (
            <div className="ag-social-fl__state-card">
              <h2 className="ag-social-fl__state-title">所选平台暂无快照记录</h2>
              <p className="ag-social-fl__state-desc">
                当前筛选的平台还没有录入任何粉丝快照，可立即手动填报、批量导入，或切换查看全部平台。
              </p>
              <div className="ag-social-fl__state-actions">
                <button
                  type="button"
                  className="ag-social-fl__btn ag-social-fl__btn--primary"
                  onClick={() => openModal("manual", getTodayDateStr(), selectedPlatforms[0])}
                >
                  填报该平台数据
                </button>
                <button
                  type="button"
                  className="ag-social-fl__btn"
                  onClick={() => setSelectedPlatforms(ALL_PLATFORM_IDS)}
                >
                  查看全部平台
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* KPI Summary Cards */}
              <section className="ag-social-fl__kpi-grid" aria-label="核心指标">
                <div className="ag-social-fl__kpi-card">
                  <span className="ag-social-fl__kpi-label">粉丝总数</span>
                  <span className="ag-social-fl__kpi-value">
                    {formatCount(series.summary.latestTotal)}
                  </span>
                  <span className="ag-social-fl__kpi-meta">
                    {series.summary.latestCompleteDate !== null
                      ? `完整快照日期：${series.summary.latestCompleteDate}`
                      : "窗口内无同日完整快照（不编造总量）"}
                  </span>
                </div>

                <div className="ag-social-fl__kpi-card">
                  <span className="ag-social-fl__kpi-label">
                    {rangeDays}天周期净增
                  </span>
                  <span
                    className={`ag-social-fl__kpi-value ${
                      series.summary.netChange === null
                        ? ""
                        : series.summary.netChange > 0
                          ? "ag-social-fl__num--up"
                          : series.summary.netChange < 0
                            ? "ag-social-fl__num--down"
                            : ""
                    }`}
                  >
                    {formatSignedDelta(series.summary.netChange)}
                  </span>
                  <span className="ag-social-fl__kpi-meta">
                    {series.summary.earliestCompleteDate !== null &&
                    series.summary.latestCompleteDate !== null &&
                    series.summary.completeDays >= 2
                      ? `${series.summary.earliestCompleteDate} → ${series.summary.latestCompleteDate}`
                      : "至少需 2 个完整快照日计算净增"}
                  </span>
                </div>

                <div className="ag-social-fl__kpi-card">
                  <span className="ag-social-fl__kpi-label">
                    {rangeDays}天增长率
                  </span>
                  <span
                    className={`ag-social-fl__kpi-value ${
                      series.summary.growthRate === null
                        ? ""
                        : series.summary.growthRate > 0
                          ? "ag-social-fl__num--up"
                          : series.summary.growthRate < 0
                            ? "ag-social-fl__num--down"
                            : ""
                    }`}
                  >
                    {formatRate(series.summary.growthRate)}
                  </span>
                  <span className="ag-social-fl__kpi-meta">
                    {series.summary.growthRate !== null
                      ? "按窗口内首尾完整快照计算"
                      : "需期初总量大于 0 且至少 2 个完整日"}
                  </span>
                </div>

                <div className="ag-social-fl__kpi-card">
                  <span className="ag-social-fl__kpi-label">快照完整度</span>
                  <span className="ag-social-fl__kpi-value">
                    {series.summary.completeDays} / {rangeDays} 天
                  </span>
                  <span className="ag-social-fl__kpi-meta">
                    {series.summary.missingDays > 0
                      ? `缺失 ${series.summary.missingDays} 天（图中断点不补齐）`
                      : "当前周期每日快照完整"}
                  </span>
                </div>
              </section>

              {/* Trend Chart Panel */}
              <section className="ag-social-fl__panel" aria-label="趋势图表">
                <div className="ag-social-fl__panel-header">
                  <div>
                    <h2 className="ag-social-fl__panel-title">
                      近 {rangeDays} 天粉丝趋势（{series.windowStart} ~{" "}
                      {series.windowEnd}）
                    </h2>
                    <p className="ag-social-fl__panel-sub">
                      点击图中任意日期可下钻查看当日各平台明细与补录快照
                    </p>
                  </div>

                  <div
                    className="ag-social-fl__segmented"
                    role="group"
                    aria-label="图表视图"
                  >
                    <button
                      type="button"
                      className={`ag-social-fl__seg-btn ${chartView === "combo" ? "ag-social-fl__seg-btn--active" : ""}`}
                      onClick={() => setChartView("combo")}
                    >
                      折线+净增柱图
                    </button>
                    <button
                      type="button"
                      className={`ag-social-fl__seg-btn ${chartView === "line" ? "ag-social-fl__seg-btn--active" : ""}`}
                      onClick={() => setChartView("line")}
                    >
                      总量折线
                    </button>
                    <button
                      type="button"
                      className={`ag-social-fl__seg-btn ${chartView === "bar" ? "ag-social-fl__seg-btn--active" : ""}`}
                      onClick={() => setChartView("bar")}
                    >
                      总量柱图
                    </button>
                  </div>
                </div>

                <TrendChart
                  points={series.points}
                  viewMode={chartView}
                  selectedDate={selectedDate}
                  onSelectDate={selectDay}
                  publicationDays={markedDays}
                  accentColor={chartAccentColor}
                  activePlatformCount={series.activePlatforms.length}
                />
              </section>

              {!focus && publicationPanel}
              {/* Date Drilldown Panel */}
              <section className="ag-social-fl__panel" aria-label="日期下钻明细">
                <div className="ag-social-fl__panel-header">
                  <div>
                    <h2 className="ag-social-fl__panel-title">
                      日期下钻明细 · {drilldown.date}
                    </h2>
                    <p className="ag-social-fl__panel-sub">
                      展示当日各平台真实快照及较前一日（{drilldown.prevDate}
                      ）变动，无快照日不推算数值
                    </p>
                  </div>

                  <div className="ag-social-fl__drill-controls">
                    <button
                      type="button"
                      className="ag-social-fl__btn ag-social-fl__btn--sm"
                      onClick={() => selectDay(addDays(selectedDate, -1))}
                    >
                      前一天
                    </button>
                    <input
                      type="date"
                      className="ag-social-fl__date-input"
                      aria-label="选择下钻日期"
                      value={selectedDate}
                      onChange={(e) => {
                        if (isValidDateStr(e.target.value)) {
                          selectDay(e.target.value);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="ag-social-fl__btn ag-social-fl__btn--sm"
                      onClick={() => selectDay(addDays(selectedDate, 1))}
                    >
                      后一天
                    </button>
                    {recordedDatesInSelection.length > 0 && (
                      <select
                        className="ag-social-fl__date-input"
                        aria-label="快速跳转已记录日期"
                        value={
                          recordedDatesInSelection.includes(selectedDate)
                            ? selectedDate
                            : ""
                        }
                        onChange={(e) => {
                          if (isValidDateStr(e.target.value)) {
                            selectDay(e.target.value);
                          }
                        }}
                      >
                        <option value="">跳转已录日期...</option>
                        {[...recordedDatesInSelection].reverse().map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="ag-social-fl__drill-summary">
                  <div className="ag-social-fl__drill-metrics">
                    <span>
                      当日合并总量：
                      <strong>
                        {drilldown.isComplete
                          ? formatCount(drilldown.total)
                          : "—（快照不完整，不合并）"}
                      </strong>
                    </span>
                    <span>
                      较前一日净增：
                      <strong
                        className={
                          drilldown.totalDelta === null
                            ? ""
                            : drilldown.totalDelta > 0
                              ? "ag-social-fl__num--up"
                              : drilldown.totalDelta < 0
                                ? "ag-social-fl__num--down"
                                : ""
                        }
                      >
                        {formatSignedDelta(drilldown.totalDelta)}
                      </strong>
                    </span>
                    <span>
                      较前一日增长率：
                      <strong>{formatRate(drilldown.totalGrowthRate)}</strong>
                    </span>
                  </div>

                  <div>
                    {drilldown.isComplete ? (
                      <span className="ag-social-fl__badge ag-social-fl__badge--ok">
                        全部已追踪平台快照完整
                      </span>
                    ) : drilldown.presentCount > 0 ? (
                      <span className="ag-social-fl__badge ag-social-fl__badge--warn">
                        缺失{" "}
                        {drilldown.missingActivePlatforms
                          .map((id) => PLATFORM_MAP[id].name)
                          .join("、")}
                      </span>
                    ) : (
                      <span className="ag-social-fl__badge ag-social-fl__badge--muted">
                        当日无任何快照
                      </span>
                    )}
                  </div>
                </div>

                <div className="ag-social-fl__table-wrap">
                  <table className="ag-social-fl__table">
                    <thead>
                      <tr>
                        <th>平台</th>
                        <th className="ag-social-fl__col-num">当日粉丝总数</th>
                        <th className="ag-social-fl__col-num">
                          前一日（{drilldown.prevDate}）
                        </th>
                        <th className="ag-social-fl__col-num">较前一日净增</th>
                        <th className="ag-social-fl__col-num">日增长率</th>
                        <th className="ag-social-fl__col-num">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {drilldown.rows.map((row) => (
                        <tr key={row.platformId}>
                          <td>
                            <span className="ag-social-fl__platform-cell">
                              <span
                                className="ag-social-fl__dot"
                                style={{ backgroundColor: row.color }}
                              />
                              <span>{row.name}</span>
                              <span className="ag-social-fl__platform-id">
                                {row.platformId}
                              </span>
                            </span>
                          </td>
                          <td className="ag-social-fl__col-num">
                            {row.count !== null ? (
                              <strong>{formatCount(row.count)}</strong>
                            ) : (
                              <span className="ag-social-fl__muted">无快照</span>
                            )}
                          </td>
                          <td className="ag-social-fl__col-num">
                            {row.prevCount !== null ? (
                              formatCount(row.prevCount)
                            ) : (
                              <span className="ag-social-fl__muted">无快照</span>
                            )}
                          </td>
                          <td
                            className={`ag-social-fl__col-num ${
                              row.delta === null
                                ? "ag-social-fl__muted"
                                : row.delta > 0
                                  ? "ag-social-fl__num--up"
                                  : row.delta < 0
                                    ? "ag-social-fl__num--down"
                                    : ""
                            }`}
                          >
                            {formatSignedDelta(row.delta)}
                          </td>
                          <td
                            className={`ag-social-fl__col-num ${
                              row.growthRate === null
                                ? "ag-social-fl__muted"
                                : row.growthRate > 0
                                  ? "ag-social-fl__num--up"
                                  : row.growthRate < 0
                                    ? "ag-social-fl__num--down"
                                    : ""
                            }`}
                          >
                            {formatRate(row.growthRate)}
                          </td>
                          <td className="ag-social-fl__col-num">
                            <span className="ag-social-fl__row-actions">
                              <button
                                type="button"
                                className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm"
                                onClick={() =>
                                  openModal("manual", drilldown.date, row.platformId)
                                }
                                disabled={isSaving}
                              >
                                {row.count !== null ? "修改" : "补录"}
                              </button>
                              {row.count !== null && (
                                <button
                                  type="button"
                                  className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm ag-social-fl__btn--danger"
                                  onClick={() => {
                                    const key = row.platformId + ':' + drilldown.date;
                                    if (deleting !== key) requestDelete(key);
                                    else {requestDelete(""); void handleDeleteSnapshot(row.platformId, drilldown.date)}
                                  }}
                                  disabled={isSaving}
                                >
                                  {deleting === row.platformId + ':' + drilldown.date ? '确认删除' : '删除'}
                                </button>
                              )}
                              {deleting === row.platformId + ':' + drilldown.date && (
                                <button type="button" className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm"
                                  onClick={()=>requestDelete("")} disabled={isSaving}>取消</button>
                              )}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Sortable Per-Platform Statistics Table */}
              <section className="ag-social-fl__panel" aria-label="各平台统计">
                <div className="ag-social-fl__panel-header">
                  <div>
                    <h2 className="ag-social-fl__panel-title">
                      各平台统计（近 {rangeDays} 天）
                    </h2>
                    <p className="ag-social-fl__panel-sub">
                      点击表头可按任意指标升降序排列；各平台独立按自身真实快照计算
                    </p>
                  </div>
                </div>

                <div className="ag-social-fl__table-wrap">
                  <table className="ag-social-fl__table">
                    <thead>
                      <tr>
                        <th>
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("name")}
                          >
                            平台 {renderSortIndicator("name")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("latestCount")}
                          >
                            窗口最新粉丝数 {renderSortIndicator("latestCount")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("netChange")}
                          >
                            周期净增 {renderSortIndicator("netChange")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("growthRate")}
                          >
                            周期增长率 {renderSortIndicator("growthRate")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("snapshotDays")}
                          >
                            快照天数 {renderSortIndicator("snapshotDays")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("missingDays")}
                          >
                            缺失天数 {renderSortIndicator("missingDays")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">
                          <button
                            type="button"
                            className="ag-social-fl__sort-btn"
                            onClick={() => handleSortClick("latestDate")}
                          >
                            最新快照日期 {renderSortIndicator("latestDate")}
                          </button>
                        </th>
                        <th className="ag-social-fl__col-num">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {platformStats.map((stat) => (
                        <tr key={stat.platformId}>
                          <td>
                            <span className="ag-social-fl__platform-cell">
                              <span
                                className="ag-social-fl__dot"
                                style={{ backgroundColor: stat.color }}
                              />
                              <span>{stat.name}</span>
                              <span className="ag-social-fl__platform-id">
                                {stat.platformId}
                              </span>
                            </span>
                          </td>
                          <td className="ag-social-fl__col-num">
                            {stat.latestCount !== null ? (
                              <strong>{formatCount(stat.latestCount)}</strong>
                            ) : (
                              <span className="ag-social-fl__muted">—</span>
                            )}
                          </td>
                          <td
                            className={`ag-social-fl__col-num ${
                              stat.netChange === null
                                ? "ag-social-fl__muted"
                                : stat.netChange > 0
                                  ? "ag-social-fl__num--up"
                                  : stat.netChange < 0
                                    ? "ag-social-fl__num--down"
                                    : ""
                            }`}
                          >
                            {formatSignedDelta(stat.netChange)}
                          </td>
                          <td
                            className={`ag-social-fl__col-num ${
                              stat.growthRate === null
                                ? "ag-social-fl__muted"
                                : stat.growthRate > 0
                                  ? "ag-social-fl__num--up"
                                  : stat.growthRate < 0
                                    ? "ag-social-fl__num--down"
                                    : ""
                            }`}
                          >
                            {formatRate(stat.growthRate)}
                          </td>
                          <td className="ag-social-fl__col-num">
                            {stat.snapshotDays} 天
                          </td>
                          <td className="ag-social-fl__col-num">
                            {stat.missingDays > 0 ? (
                              <span className="ag-social-fl__muted">
                                {stat.missingDays} 天
                              </span>
                            ) : (
                              "0 天"
                            )}
                          </td>
                          <td className="ag-social-fl__col-num">
                            {stat.latestDate ?? (
                              <span className="ag-social-fl__muted">—</span>
                            )}
                          </td>
                          <td className="ag-social-fl__col-num">
                            <span className="ag-social-fl__row-actions">
                              <button
                                type="button"
                                className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm"
                                onClick={() =>
                                  setSelectedPlatforms([stat.platformId])
                                }
                              >
                                仅看
                              </button>
                              <button
                                type="button"
                                className="ag-social-fl__btn ag-social-fl__btn--ghost ag-social-fl__btn--sm"
                                onClick={() =>
                                  openModal(
                                    "manual",
                                    stat.latestDate ?? selectedDate,
                                    stat.platformId,
                                  )
                                }
                                disabled={isSaving}
                              >
                                填报
                              </button>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </>
      )}

      <DataEntryModal
        open={modalOpen}
        saveError={feedback?.kind === "error" ? feedback.text : ""}
        initialTab={modalTab}
        initialDate={modalInitDate}
        initialPlatform={modalInitPlatform}
        existingData={data}
        isSaving={isSaving}
        onClose={() => setModalOpen(false)}
        onManualSubmit={handleManualSubmit}
        onImportSubmit={handleImportSubmit}
        onCopyTemplate={handleCopyTemplate}
      />
    </div>
  );
}
