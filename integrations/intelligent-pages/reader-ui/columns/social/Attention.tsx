import { useReaderHost } from "../../host";
import { SourceManager, SourceAction, type RegisteredSource } from './SourceManager'
import { Dossier } from './Dossier'
import { DecisionControls, useDecisions } from '../research/decision-controls'
import { useReaderNavigation } from '../../ui/runtime/client-router'
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { readQuery } from "../../ui/runtime/client-query";
import "./attention.css";

export interface AttentionProps {
  url: URL;
}

type TabKey = "focus" | "weekly" | "entities" | "rss" | "keywords";
type FocusBucket = "selected" | "standby" | "history" | "paused" | "retired" | "expanded";
type EntityCategory =
  | "persons"
  | "organizations"
  | "products"
  | "companies"
  | "models"
  | "repos";
interface PaginationInfo {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface TabCounts {
  focus: number;
  weekly: number;
  entities: number;
  rss: number;
  keywords: number;
}

interface SourceStats {
  source_id: string;
  days: number;
  errors: number;
  ingested: number;
  cited: number;
  newCount: number;
}

interface DossierPreview {
  sourceCount?: number;
  externalOnly?: boolean;
  latestSource?: {key:string; title:string; date:string} | null;
}

interface AttentionRow extends DossierPreview {
  decisionId: string;
  entityId: string;
  name: string;
  advice: string;
  active: boolean;
  ref: string;
  version: string;
  condition: string;
  side: string;
  future: string;
  score: number | null;
  gap: number | null;
  pending: number | null;
  leads: number | null;
  kind: string;
  origin: string;
  query: string;
  source_id: string;
  why: string;
  bucket?: FocusBucket;
  stats: SourceStats | null;
}

interface FocusSectionData {
  available: boolean;
  date: string;
  expires: string;
  week: string;
  expanded: string;
  bucket: FocusBucket;
  bucketCounts: {
    standby: number;
    selected: number;
    history: number;
    paused: number;
    retired: number;
    expanded: number;
  };
  statsSummary: {
    sources: number;
    ingested: number;
    cited: number;
    newCount: number;
    errors: number;
  };
  facets: {
    kinds: string[];
    sides: string[];
    origins: string[];
  };
  filters: {
    q: string;
    kind: string;
    side: string;
    origin: string;
    sort: string;
  };
  items: AttentionRow[];
  pagination: PaginationInfo;
}

interface WeeklySectionData {
  preview: boolean;
  reviewedThisWeek: number;
  availableSuggestions: number;
  reviewed: number;
  total: number;
  available: boolean;
  selectedWeek: string;
  availableWeeks: string[];
  facets: {
    kinds: string[];
    sides: string[];
    origins: string[];
  };
  filters: {
    q: string;
    kind: string;
    side: string;
    origin: string;
    sort: string;
  };
  items: AttentionRow[];
  pagination: PaginationInfo;
}

interface EntityListItem extends DossierPreview {
  decisionId: string;
  id: string;
  category: EntityCategory;
  categoryLabel: string;
  name: string;
  title: string;
  summary: string;
  hasIndex: boolean;
  hasSources: boolean;
  hasTimeline: boolean;
}

interface EntitiesSectionData {
  totalAll: number;
  countsByCategory: Record<EntityCategory, number>;
  categories: Array<{ key: EntityCategory; label: string; count: number }>;
  filters: {
    q: string;
    entityType: string;
  };
  items: EntityListItem[];
  pagination: PaginationInfo;
}

interface RssSourceItem extends RegisteredSource {
  id: string;
  url: string;
  category: string;
  status: string;
  stats: SourceStats | null;
}

interface RssSectionData {
  available: boolean;
  totalAll: number;
  statusCounts: Array<{ status: string; count: number }>;
  facets: {
    categories: string[];
    statuses: string[];
  };
  filters: {
    q: string;
    category: string;
    status: string;
  };
  items: RssSourceItem[];
  pagination: PaginationInfo;
}

interface KeywordFileSummary {
  key: string;
  label: string;
  status: string;
  count: number;
  available: boolean;
}

interface KeywordItem extends RegisteredSource {
  file: string;
  fileLabel: string;
  field: string;
  fieldLabel: string;
  sourceName: string;
  query: string;
  category: string;
  status: string;
}

interface KeywordsSectionData {
  totalAll: number;
  files: KeywordFileSummary[];
  facets: {
    fields: Array<{ key: string; label: string }>;
    statuses: string[];
    categories: string[];
  };
  filters: {
    q: string;
    file: string;
    field: string;
    status: string;
    category: string;
  };
  items: KeywordItem[];
  pagination: PaginationInfo;
}

interface AttentionBoardData {
  tab: TabKey;
  header: {
    date: string;
    expires: string;
    week: string;
  };
  tabCounts: TabCounts;
  focus: FocusSectionData | null;
  weekly: WeeklySectionData | null;
  entities: EntitiesSectionData | null;
  rss: RssSectionData | null;
  keywords: KeywordsSectionData | null;
}

const TAB_ITEMS: ReadonlyArray<{ key: TabKey; label: string }> = [
  { key: "focus", label: "我的关注" },
  { key: "weekly", label: "本周建议" },
  { key: "entities", label: "实体库" },
  { key: "rss", label: "RSS 与 URL" },
  { key: "keywords", label: "关键词" },
];

const SORT_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "default", label: "默认顺序" },
  { key: "score_desc", label: "评分降序" },
  { key: "gap_desc", label: "缺口降序" },
  { key: "pending_desc", label: "待处理降序" },
  { key: "leads_desc", label: "线索降序" },
  { key: "cited_desc", label: "引用降序" },
  { key: "ingested_desc", label: "入库降序" },
  { key: "errors_desc", label: "错误降序" },
];

const BUCKET_LABELS: ReadonlyArray<{ key: FocusBucket; label: string }> = [
  { key: "selected", label: "本期入选" },
  { key: "standby", label: "候补名单" },
  { key: "history", label: "历史记录" },
  { key: "paused", label: "已暂停" },
  { key: "retired", label: "已退役" },
  { key: "expanded", label: "已扩展" },
];

function buildHref(
  basePath: string,
  params: Record<string, string | number | undefined | null>,
): string {
  const search = new URLSearchParams();
  for (const [key, rawVal] of Object.entries(params)) {
    if (rawVal === undefined || rawVal === null) continue;
    const strVal = String(rawVal).trim();
    if (!strVal) continue;
    if (key === "page" && strVal === "1") continue;
    if (key === "tab" && strVal === "focus") continue;
    if (key === "bucket" && strVal === "selected") continue;
    if (key === "sort" && strVal === "default") continue;
    if (key === "section" && strVal === "all") continue;
    search.set(key, strVal);
  }
  const qs = search.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function formatNumber(value: number | null): string {
  if (value === null) return "—";
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(2);
}

function parseRoute(pathname: string):
  | { kind: "board" }
  | { kind: "entity"; id: string }
  | { kind: "unknown" } {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (normalized === "/attention") {
    return { kind: "board" };
  }
  const entityMatch = /^\/attention\/entity\/([^/]+)$/.exec(normalized);
  if (entityMatch && entityMatch[1]) {
    try {
      return { kind: "entity", id: decodeURIComponent(entityMatch[1]) };
    } catch {
      return { kind: "entity", id: entityMatch[1] };
    }
  }
  return { kind: "unknown" };
}

function getPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const result: Array<number | "ellipsis"> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) result.push("ellipsis");
  for (let p = left; p <= right; p += 1) {
    result.push(p);
  }
  if (right < total - 1) result.push("ellipsis");
  result.push(total);
  return result;
}

function SearchBar(props: {
  basePath: string;
  currentParams: Record<string, string | undefined>;
  initialQuery: string;
  placeholder: string;
  resultText: string;
}) {
  const { basePath, currentParams, initialQuery, placeholder, resultText } = props;
  const [queryText, setQueryText] = useState(initialQuery);
  const submitLinkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    setQueryText(initialQuery);
  }, [initialQuery]);

  const searchHref = buildHref(basePath, {
    ...currentParams,
    q: queryText.trim() || undefined,
    page: undefined,
  });

  const clearHref = buildHref(basePath, {
    ...currentParams,
    q: undefined,
    page: undefined,
  });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitLinkRef.current?.click();
  };

  return (
    <div className="ag-social-attention__search-row">
      <form
        className="ag-social-attention__search-form"
        method="get"
        action={basePath}
        onSubmit={handleSubmit}
      >
        <input
          type="search"
          name="q"
          className="ag-social-attention__search-input"
          value={queryText}
          onChange={(e) => setQueryText(e.target.value)}
          placeholder={placeholder}
          aria-label="关键词检索"
        />
        <a
          ref={submitLinkRef}
          href={searchHref}
          className="ag-social-attention__btn-link ag-social-attention__btn-link--primary"
        >
          检索
        </a>
        {initialQuery ? (
          <a href={clearHref} className="ag-social-attention__btn-link">
            清除
          </a>
        ) : null}
      </form>
      <span className="ag-social-attention__result-meta">{resultText}</span>
    </div>
  );
}

function PaginationBar(props: {
  pagination: PaginationInfo;
  buildPageHref: (page: number) => string;
}) {
  const { pagination, buildPageHref } = props;
  if (pagination.total === 0) return null;

  const { page, pageSize, total, totalPages } = pagination;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const pages = getPageNumbers(page, totalPages);

  return (
    <nav className="ag-social-attention__pagination" aria-label="分页导航">
      <span className="ag-social-attention__page-info">
        显示第 {start}–{end} 条，共 {total} 条（第 {page} / {totalPages} 页）
      </span>
      {totalPages > 1 ? (
        <div className="ag-social-attention__page-links">
          {page > 1 ? (
            <a
              href={buildPageHref(page - 1)}
              className="ag-social-attention__page-link"
            >
              上一页
            </a>
          ) : (
            <span className="ag-social-attention__page-link ag-social-attention__page-link--disabled">
              上一页
            </span>
          )}
          {pages.map((entry, index) =>
            entry === "ellipsis" ? (
              <span
                key={`ellipsis-${index}`}
                className="ag-social-attention__page-ellipsis"
              >
                …
              </span>
            ) : entry === page ? (
              <span
                key={entry}
                className="ag-social-attention__page-link ag-social-attention__page-link--active"
                aria-current="page"
              >
                {entry}
              </span>
            ) : (
              <a
                key={entry}
                href={buildPageHref(entry)}
                className="ag-social-attention__page-link"
              >
                {entry}
              </a>
            ),
          )}
          {page < totalPages ? (
            <a
              href={buildPageHref(page + 1)}
              className="ag-social-attention__page-link"
            >
              下一页
            </a>
          ) : (
            <span className="ag-social-attention__page-link ag-social-attention__page-link--disabled">
              下一页
            </span>
          )}
        </div>
      ) : null}
    </nav>
  );
}

function SourceLinks({item,id}:{item:DossierPreview;id:string}) {
  const nav=useReaderNavigation()
  if (!item.sourceCount || !id) return null
  const params=new URLSearchParams(nav.search)
  params.set('section','sources')
  const base='/attention/entity/'+encodeURIComponent(id)+'?'
  const href=base+params.toString()
  if (item.latestSource) params.set('source',item.latestSource.key)
  return <div className="social-entity-source">
    <a href={href}>{item.externalOnly?'档案外链':'查看来源'} · {item.sourceCount}</a>
    {item.latestSource && <a href={base+params.toString()}>最近收录 · {item.latestSource.title}</a>}
  </div>
}

function AttentionRowCard(props: { row: AttentionRow }) {
  const { row } = props;
  const nav = useReaderNavigation();
  const primaryTitle = row.name || row.query || row.ref || row.source_id || "未命名条目";
  const profile = row.entityId && '/attention/entity/' + row.entityId + nav.search;
  const judgment = /^[a-z0-9][a-z0-9_-]{0,119}$/.test(row.ref) && /^[1-9]\d*$/.test(row.version)
    && '/research/judgment-' + row.ref + '?v=' + row.version;
  const back = nav.pathname + nav.search + '#' + row.decisionId;


  return (
    <article className="ag-social-attention__card" id={row.decisionId || undefined}>
      <div className="ag-social-attention__card-top">
        <div className="ag-social-attention__card-ident">
          <span className="ag-social-attention__card-ref">{profile ? <a href={profile}>{primaryTitle} ↗</a> : primaryTitle}</span>
          {row.advice && <span className="ag-social-attention__tag">建议{row.advice}</span>}
          {row.active && <span className="ag-social-attention__tag">本期入选</span>}
          {row.version ? (
            <span className="ag-social-attention__tag">v{row.version}</span>
          ) : null}
          {row.kind ? (
            <span className="ag-social-attention__tag ag-social-attention__tag--strong">
              {row.kind}
            </span>
          ) : null}
          {row.side ? (
            <span className="ag-social-attention__tag">{row.side}</span>
          ) : null}
          {row.origin ? (
            <span className="ag-social-attention__tag">{row.origin}</span>
          ) : null}
        </div>
        <div className="ag-social-attention__metrics">
          {row.score !== null ? (
            <span className="ag-social-attention__metric">
              评分 <strong>{formatNumber(row.score)}</strong>
            </span>
          ) : null}
          {row.gap !== null ? (
            <span className="ag-social-attention__metric">
              缺口 <strong>{formatNumber(row.gap)}</strong>
            </span>
          ) : null}
          {row.pending !== null ? (
            <span className="ag-social-attention__metric">
              待处理 <strong>{formatNumber(row.pending)}</strong>
            </span>
          ) : null}
          {row.leads !== null ? (
            <span className="ag-social-attention__metric">
              线索 <strong>{formatNumber(row.leads)}</strong>
            </span>
          ) : null}
        </div>
      </div>

      {row.name && row.query ? (
        <div className="ag-social-attention__query-box">{row.query}</div>
      ) : null}

      {row.why ? <p className="ag-social-attention__why">{row.why}</p> : null}

      {row.source_id || row.condition || row.future ? (
        <div className="ag-social-attention__detail-grid">
          {row.source_id ? (
            <div className="ag-social-attention__detail-item">
              <span className="ag-social-attention__detail-key">来源 ID：</span>
              <span className="ag-social-attention__mono">{row.source_id}</span>
            </div>
          ) : null}
          {row.condition ? (
            <div className="ag-social-attention__detail-item">
              <span className="ag-social-attention__detail-key">条件：</span>
              <span className="ag-social-attention__detail-val">
                {row.condition}
              </span>
            </div>
          ) : null}
          {row.future ? (
            <div className="ag-social-attention__detail-item">
              <span className="ag-social-attention__detail-key">后续方向：</span>
              <span className="ag-social-attention__detail-val">
                {row.future}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      <nav className="ag-social-attention__breadcrumb">
        {profile && <a href={profile}>查看档案</a>}
        {judgment && <a href={judgment}>对应判断 · {row.ref} · 第 {row.version} 版 ↗</a>}
        {row.advice === '替换' && <a href="/attention?tab=keywords">调整检索词</a>}
      </nav>
      {row.entityId && <SourceLinks item={row} id={row.entityId}/>}
      {row.decisionId && <DecisionControls kind="follow" id={row.decisionId} title={primaryTitle}
        href={profile || back} actions={[{key:'yes',label:'跟踪'},{key:'no',label:'停止跟踪'}]}/>}
      {row.stats ? (
        <div className="ag-social-attention__stats-bar">
          <span>
            跟踪天数 <strong>{row.stats.days}</strong>
          </span>
          <span>
            入库 <strong>{row.stats.ingested}</strong>
          </span>
          <span>
            新增 <strong>{row.stats.newCount}</strong>
          </span>
          <span>
            引用 <strong>{row.stats.cited}</strong>
          </span>
          <span>
            错误 <strong>{row.stats.errors}</strong>
          </span>
        </div>
      ) : null}
    </article>
  );
}

function FocusSection(props: { data: FocusSectionData }) {
  const { data } = props;
  const baseParams: Record<string, string | undefined> = {
    state:new URLSearchParams(useReaderNavigation().search).get("state") || undefined,
    tab: "focus",
    bucket: data.bucket,
    q: data.filters.q || undefined,
    kind: data.filters.kind || undefined,
    side: data.filters.side || undefined,
    origin: data.filters.origin || undefined,
    sort: data.filters.sort !== "default" ? data.filters.sort : undefined,
  };

  const visibleBuckets = BUCKET_LABELS.filter(
    (item) =>
      item.key !== "expanded" || data.bucketCounts.expanded > 0 || data.bucket === "expanded",
  );

  return (
    <section aria-label="关注列表">
      <div className="ag-social-attention__kpi-grid">
        <div className="ag-social-attention__kpi-card">
          <span className="ag-social-attention__kpi-label">本期入选</span>
          <span className="ag-social-attention__kpi-value">
            {data.bucketCounts.selected}
          </span>
          <span className="ag-social-attention__kpi-sub">
            {data.expanded ? `扩展状态：${data.expanded}` : "当前周期关注项"}
          </span>
        </div>
        <div className="ag-social-attention__kpi-card">
          <span className="ag-social-attention__kpi-label">历史跟踪</span>
          <span className="ag-social-attention__kpi-value">
            {data.bucketCounts.history}
          </span>
          <span className="ag-social-attention__kpi-sub">
            按 source_id 归档记录
          </span>
        </div>
        <div className="ag-social-attention__kpi-card">
          <span className="ag-social-attention__kpi-label">暂停 / 退役</span>
          <span className="ag-social-attention__kpi-value">
            {data.bucketCounts.paused} / {data.bucketCounts.retired}
          </span>
          <span className="ag-social-attention__kpi-sub">已暂停与已退役条目</span>
        </div>
        <div className="ag-social-attention__kpi-card">
          <span className="ag-social-attention__kpi-label">来源统计汇总</span>
          <span className="ag-social-attention__kpi-value">
            {data.statsSummary.ingested}
          </span>
          <span className="ag-social-attention__kpi-sub">
            来源 {data.statsSummary.sources} · 新增 {data.statsSummary.newCount} ·
            引用 {data.statsSummary.cited} · 错误 {data.statsSummary.errors}
          </span>
        </div>
      </div>

      <div className="ag-social-attention__toolbar">
        <SearchBar
          basePath="/attention"
          currentParams={baseParams}
          initialQuery={data.filters.q}
          placeholder="检索引用、查询词、来源 ID、原因或条件…"
          resultText={`共 ${data.pagination.total} 条记录`}
        />

        <div className="ag-social-attention__filter-group">
          <span className="ag-social-attention__filter-label">分组</span>
          {visibleBuckets.map((item) => {
            const count = data.bucketCounts[item.key];
            const active = data.bucket === item.key;
            return (
              <a
                key={item.key}
                href={buildHref("/attention", {
                  tab: "focus",
                  bucket: item.key,
                  q: data.filters.q || undefined,
                })}
                className={
                  active
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                <span>{item.label}</span>
                <span className="ag-social-attention__chip-count">{count}</span>
              </a>
            );
          })}
        </div>

        {data.facets.kinds.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">类型</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                kind: undefined,
                page: undefined,
              })}
              className={
                !data.filters.kind
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.kinds.map((kind) => (
              <a
                key={kind}
                href={buildHref("/attention", {
                  ...baseParams,
                  kind,
                  page: undefined,
                })}
                className={
                  data.filters.kind === kind
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {kind}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.sides.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">侧别</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                side: undefined,
                page: undefined,
              })}
              className={
                !data.filters.side
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.sides.map((side) => (
              <a
                key={side}
                href={buildHref("/attention", {
                  ...baseParams,
                  side,
                  page: undefined,
                })}
                className={
                  data.filters.side === side
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {side}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.origins.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">来源</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                origin: undefined,
                page: undefined,
              })}
              className={
                !data.filters.origin
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.origins.map((origin) => (
              <a
                key={origin}
                href={buildHref("/attention", {
                  ...baseParams,
                  origin,
                  page: undefined,
                })}
                className={
                  data.filters.origin === origin
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {origin}
              </a>
            ))}
          </div>
        ) : null}

        <div className="ag-social-attention__filter-group">
          <span className="ag-social-attention__filter-label">排序</span>
          {SORT_OPTIONS.map((opt) => (
            <a
              key={opt.key}
              href={buildHref("/attention", {
                ...baseParams,
                sort: opt.key,
                page: undefined,
              })}
              className={
                data.filters.sort === opt.key
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              {opt.label}
            </a>
          ))}
        </div>
      </div>

      {!data.available ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">暂无当前关注数据</p>
          <p className="ag-social-attention__empty-desc">
            未读取到 runs/pipeline/attention/current.json 内容。
          </p>
        </div>
      ) : data.items.length === 0 ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">没有匹配的关注条目</p>
          <p className="ag-social-attention__empty-desc">
            请尝试调整分组、筛选条件或清空检索词。
          </p>
        </div>
      ) : (
        <div className="ag-social-attention__cards">
          {data.items.map((row, idx) => (
            <AttentionRowCard
              key={`${row.source_id || row.ref}-${row.version}-${idx}`}
              row={row}
            />
          ))}
        </div>
      )}

      <PaginationBar
        pagination={data.pagination}
        buildPageHref={(page) => buildHref("/attention", { ...baseParams, page })}
      />
    </section>
  );
}

function WeeklySection(props: { data: WeeklySectionData }) {
  const { data } = props;
  const baseParams: Record<string, string | undefined> = {
    state:new URLSearchParams(useReaderNavigation().search).get("state") || undefined,
    tab: "weekly",
    week: data.selectedWeek || undefined,
    q: data.filters.q || undefined,
    kind: data.filters.kind || undefined,
    side: data.filters.side || undefined,
    origin: data.filters.origin || undefined,
    sort: data.filters.sort !== "default" ? data.filters.sort : undefined,
  };

  return (
    <section aria-label="每周建议">
      <div className="ag-social-attention__toolbar">
        <SearchBar
          basePath="/attention"
          currentParams={baseParams}
          initialQuery={data.filters.q}
          placeholder="检索每周建议的引用、查询词、来源 ID 或原因…"
          resultText={
            data.selectedWeek
              ? `当前周次 ${data.selectedWeek} · 共 ${data.pagination.total} 条`
              : `共 ${data.pagination.total} 条`
          }
        />

        {data.availableWeeks.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">周次</span>
            {data.availableWeeks.map((week, idx) => (
              <a
                key={week}
                href={buildHref("/attention", {
                  tab: "weekly",
                  week,
                  q: data.filters.q || undefined,
                })}
                className={
                  data.selectedWeek === week
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                <span>{week}</span>
                {idx === 0 ? (
                  <span className="ag-social-attention__chip-count">最新</span>
                ) : null}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.kinds.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">类型</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                kind: undefined,
                page: undefined,
              })}
              className={
                !data.filters.kind
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.kinds.map((kind) => (
              <a
                key={kind}
                href={buildHref("/attention", {
                  ...baseParams,
                  kind,
                  page: undefined,
                })}
                className={
                  data.filters.kind === kind
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {kind}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.sides.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">侧别</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                side: undefined,
                page: undefined,
              })}
              className={
                !data.filters.side
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.sides.map((side) => (
              <a
                key={side}
                href={buildHref("/attention", {
                  ...baseParams,
                  side,
                  page: undefined,
                })}
                className={
                  data.filters.side === side
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {side}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.origins.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">来源</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                origin: undefined,
                page: undefined,
              })}
              className={
                !data.filters.origin
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.origins.map((origin) => (
              <a
                key={origin}
                href={buildHref("/attention", {
                  ...baseParams,
                  origin,
                  page: undefined,
                })}
                className={
                  data.filters.origin === origin
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {origin}
              </a>
            ))}
          </div>
        ) : null}

        <div className="ag-social-attention__filter-group">
          <span className="ag-social-attention__filter-label">排序</span>
          {SORT_OPTIONS.map((opt) => (
            <a
              key={opt.key}
              href={buildHref("/attention", {
                ...baseParams,
                sort: opt.key,
                page: undefined,
              })}
              className={
                data.filters.sort === opt.key
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              {opt.label}
            </a>
          ))}
        </div>
      </div>

      {!data.available ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">暂无每周建议文件</p>
          <p className="ag-social-attention__empty-desc">
            未在 runs/pipeline/attention/weekly 目录发现 YYYY-Wnn.json 文件。
          </p>
        </div>
      ) : data.items.length === 0 ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">当前条件下无建议条目</p>
          <p className="ag-social-attention__empty-desc">
            可切换周次或重置筛选条件后查看。
          </p>
        </div>
      ) : (
        <div className="ag-social-attention__cards">
          {data.items.map((row, idx) => (
            <AttentionRowCard
              key={`${row.source_id || row.ref}-${row.version}-${idx}`}
              row={row}
            />
          ))}
        </div>
      )}

      <PaginationBar
        pagination={data.pagination}
        buildPageHref={(page) => buildHref("/attention", { ...baseParams, page })}
      />
    </section>
  );
}

function EntitiesSection(props: { data: EntitiesSectionData }) {
  const nav = useReaderNavigation();
  const { data } = props;
  const baseParams: Record<string, string | undefined> = {
    state:new URLSearchParams(nav.search).get("state") || undefined,
    tab: "entities",
    entityType: data.filters.entityType || undefined,
    q: data.filters.q || undefined,
  };

  return (
    <section aria-label="实体库">
      <div className="ag-social-attention__toolbar">
        <SearchBar
          basePath="/attention"
          currentParams={baseParams}
          initialQuery={data.filters.q}
          placeholder="检索人物、组织、产品、公司、模型或代码仓库…"
          resultText={`匹配 ${data.pagination.total} / 总计 ${data.totalAll} 个实体`}
        />

        <div className="ag-social-attention__filter-group">
          <span className="ag-social-attention__filter-label">分类</span>
          <a
            href={buildHref("/attention", {
              tab: "entities",
              q: data.filters.q || undefined,
            })}
            className={
              !data.filters.entityType
                ? "ag-social-attention__chip ag-social-attention__chip--active"
                : "ag-social-attention__chip"
            }
          >
            <span>全部</span>
            <span className="ag-social-attention__chip-count">
              {data.totalAll}
            </span>
          </a>
          {data.categories.map((cat) => (
            <a
              key={cat.key}
              href={buildHref("/attention", {
                tab: "entities",
                entityType: cat.key,
                q: data.filters.q || undefined,
              })}
              className={
                data.filters.entityType === cat.key
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              <span>{cat.label}</span>
              <span className="ag-social-attention__chip-count">{cat.count}</span>
            </a>
          ))}
        </div>
      </div>

      {data.items.length === 0 ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">暂无匹配的实体档案</p>
          <p className="ag-social-attention__empty-desc">
            {data.totalAll === 0
              ? "wiki/entities 目录下暂无已归档实体。"
              : "请尝试调整分类或检索关键词。"}
          </p>
        </div>
      ) : (
        <div className="ag-social-attention__entity-grid">
          {data.items.map((item) => (
            <article id={item.id} key={item.id} className="ag-social-attention__entity-card">
            <a href={`/attention/entity/${item.id}` + nav.search}>
              <div className="ag-social-attention__entity-card-head">
                <div>
                  <h3 className="ag-social-attention__entity-title">
                    {item.title}
                  </h3>
                  {item.title !== item.name ? (
                    <span className="ag-social-attention__entity-slug">
                      {item.name}
                    </span>
                  ) : null}
                </div>
                <span className="ag-social-attention__tag ag-social-attention__tag--strong">
                  {item.categoryLabel}
                </span>
              </div>

              {item.summary ? (
                <p className="ag-social-attention__entity-summary">
                  {item.summary}
                </p>
              ) : (
                <p className="ag-social-attention__entity-summary">
                  点击查看实体档案、出处与时间线记录。
                </p>
              )}

              <div className="ag-social-attention__entity-files">
                {item.hasIndex ? (
                  <span className="ag-social-attention__tag">档案</span>
                ) : null}
                {item.hasSources ? (
                  <span className="ag-social-attention__tag">出处</span>
                ) : null}
                {item.hasTimeline ? (
                  <span className="ag-social-attention__tag">时间线</span>
                ) : null}
              </div>
            </a>
            <SourceLinks item={item} id={item.id}/>
            <DecisionControls kind="follow" id={item.decisionId} title={item.title}
              href={'/attention/entity/' + item.id + nav.search}/>
            </article>
          ))}
        </div>
      )}

      <PaginationBar
        pagination={data.pagination}
        buildPageHref={(page) => buildHref("/attention", { ...baseParams, page })}
      />
    </section>
  );
}

function RssSection(props: { data: RssSectionData }) {
  const { data } = props;
  const baseParams: Record<string, string | undefined> = {
    tab: "rss",
    category: data.filters.category || undefined,
    status: data.filters.status || undefined,
    q: data.filters.q || undefined,
  };

  return (
    <section aria-label="RSS 与网页">
      {data.statusCounts.length > 0 ? (
        <div className="ag-social-attention__kpi-grid">
          <div className="ag-social-attention__kpi-card">
            <span className="ag-social-attention__kpi-label">订阅源总数</span>
            <span className="ag-social-attention__kpi-value">
              {data.totalAll}
            </span>
          </div>
          {data.statusCounts.slice(0, 3).map((item) => (
            <div key={item.status} className="ag-social-attention__kpi-card">
              <span className="ag-social-attention__kpi-label">
                状态 · {item.status}
              </span>
              <span className="ag-social-attention__kpi-value">
                {item.count}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="ag-social-attention__toolbar">
        <SearchBar
          basePath="/attention"
          currentParams={baseParams}
          initialQuery={data.filters.q}
          placeholder="检索 RSS ID、URL、分类或状态…"
          resultText={`匹配 ${data.pagination.total} / 总计 ${data.totalAll} 条`}
        />

        {data.facets.statuses.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">状态</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                status: undefined,
                page: undefined,
              })}
              className={
                !data.filters.status
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.statuses.map((status) => (
              <a
                key={status}
                href={buildHref("/attention", {
                  ...baseParams,
                  status,
                  page: undefined,
                })}
                className={
                  data.filters.status === status
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {status}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.categories.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">分类</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                category: undefined,
                page: undefined,
              })}
              className={
                !data.filters.category
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.categories.map((category) => (
              <a
                key={category}
                href={buildHref("/attention", {
                  ...baseParams,
                  category,
                  page: undefined,
                })}
                className={
                  data.filters.category === category
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {category}
              </a>
            ))}
          </div>
        ) : null}
      </div>

      {!data.available ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">暂无 RSS 与网页配置</p>
          <p className="ag-social-attention__empty-desc">
            未读取到 keywords/rss_sources.json 中的 sources 列表。
          </p>
        </div>
      ) : data.items.length === 0 ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">没有匹配的 RSS 源</p>
          <p className="ag-social-attention__empty-desc">
            请尝试调整分类、状态或检索关键词。
          </p>
        </div>
      ) : (
        <div className="ag-social-attention__table-wrap">
          <table className="ag-social-attention__table">
            <thead>
              <tr>
                <th>ID</th>
                <th>地址</th>
                <th>分类</th>
                <th>状态</th>
                <th>运行统计</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item, idx) => (
                <tr key={`${item.id}-${idx}`}>
                  <td>
                    <span className="ag-social-attention__mono">
                      {item.id || "—"}
                    </span>
                  </td>
                  <td>
                    <span className="ag-social-attention__mono">
                      {item.url || "—"}
                    </span>
                    <SourceAction item={item} text={item.url} label={item.id}/>
                  </td>
                  <td>
                    {item.category ? (
                      <span className="ag-social-attention__tag">
                        {item.category}
                      </span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                  <td>
                    {item.status ? (
                      <span className="ag-social-attention__tag ag-social-attention__tag--strong">
                        {item.status}
                      </span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                  <td>
                    {item.stats ? (
                      <span className="ag-social-attention__muted">
                        {item.stats.days}天 · 入库 {item.stats.ingested} · 引用{" "}
                        {item.stats.cited} · 错误 {item.stats.errors}
                      </span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PaginationBar
        pagination={data.pagination}
        buildPageHref={(page) => buildHref("/attention", { ...baseParams, page })}
      />
    </section>
  );
}

function KeywordsSection(props: { data: KeywordsSectionData }) {
  const { data } = props;
  const baseParams: Record<string, string | undefined> = {
    tab: "keywords",
    file: data.filters.file || undefined,
    field: data.filters.field || undefined,
    status: data.filters.status || undefined,
    category: data.filters.category || undefined,
    q: data.filters.q || undefined,
  };

  return (
    <section aria-label="关键词白名单">
      <div className="ag-social-attention__pack-grid">
        <a
          href={buildHref("/attention", {
            tab: "keywords",
            q: data.filters.q || undefined,
          })}
          className={
            !data.filters.file
              ? "ag-social-attention__pack-card ag-social-attention__pack-card--active"
              : "ag-social-attention__pack-card"
          }
        >
          <span className="ag-social-attention__pack-title">全部词库文件</span>
          <div className="ag-social-attention__pack-meta">
            <span>{data.files.filter((f) => f.available).length} / {data.files.length} 已就绪</span>
            <span>{data.totalAll} 条</span>
          </div>
        </a>
        {data.files.map((fileItem) => (
          <a
            key={fileItem.key}
            href={buildHref("/attention", {
              tab: "keywords",
              file: fileItem.key,
              q: data.filters.q || undefined,
            })}
            className={
              data.filters.file === fileItem.key
                ? "ag-social-attention__pack-card ag-social-attention__pack-card--active"
                : "ag-social-attention__pack-card"
            }
          >
            <span className="ag-social-attention__pack-title">
              {fileItem.label}
            </span>
            <div className="ag-social-attention__pack-meta">
              <span>
                {fileItem.available
                  ? fileItem.status || "已加载"
                  : "未配置"}
              </span>
              <span>{fileItem.count} 条</span>
            </div>
          </a>
        ))}
      </div>

      <div className="ag-social-attention__toolbar">
        <SearchBar
          basePath="/attention"
          currentParams={baseParams}
          initialQuery={data.filters.q}
          placeholder="检索关键词、查询表达式、子版块、分类或词库名…"
          resultText={`匹配 ${data.pagination.total} / 总计 ${data.totalAll} 条`}
        />

        {data.facets.fields.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">集合</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                field: undefined,
                page: undefined,
              })}
              className={
                !data.filters.field
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.fields.map((fieldItem) => (
              <a
                key={fieldItem.key}
                href={buildHref("/attention", {
                  ...baseParams,
                  field: fieldItem.key,
                  page: undefined,
                })}
                className={
                  data.filters.field === fieldItem.key
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {fieldItem.label}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.statuses.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">状态</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                status: undefined,
                page: undefined,
              })}
              className={
                !data.filters.status
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.statuses.map((status) => (
              <a
                key={status}
                href={buildHref("/attention", {
                  ...baseParams,
                  status,
                  page: undefined,
                })}
                className={
                  data.filters.status === status
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {status}
              </a>
            ))}
          </div>
        ) : null}

        {data.facets.categories.length > 0 ? (
          <div className="ag-social-attention__filter-group">
            <span className="ag-social-attention__filter-label">分类</span>
            <a
              href={buildHref("/attention", {
                ...baseParams,
                category: undefined,
                page: undefined,
              })}
              className={
                !data.filters.category
                  ? "ag-social-attention__chip ag-social-attention__chip--active"
                  : "ag-social-attention__chip"
              }
            >
              全部
            </a>
            {data.facets.categories.map((category) => (
              <a
                key={category}
                href={buildHref("/attention", {
                  ...baseParams,
                  category,
                  page: undefined,
                })}
                className={
                  data.filters.category === category
                    ? "ag-social-attention__chip ag-social-attention__chip--active"
                    : "ag-social-attention__chip"
                }
              >
                {category}
              </a>
            ))}
          </div>
        ) : null}
      </div>

      {data.items.length === 0 ? (
        <div className="ag-social-attention__empty">
          <p className="ag-social-attention__empty-title">暂无匹配的关键词条目</p>
          <p className="ag-social-attention__empty-desc">
            {data.totalAll === 0
              ? "白名单关键词文件中暂无可展示条目。"
              : "请尝试调整词库、集合或检索关键词。"}
          </p>
        </div>
      ) : (
        <div className="ag-social-attention__table-wrap">
          <table className="ag-social-attention__table">
            <thead>
              <tr>
                <th>关键词 / 表达式</th>
                <th>分类</th>
                <th>所属词库</th>
                <th>集合字段</th>
                <th>子来源</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item, idx) => (
                <tr key={`${item.file}-${item.field}-${item.query}-${idx}`}>
                  <td>
                    <span className="ag-social-attention__mono">
                      {item.query || "—"}
                    </span>
                    <SourceAction item={item} text={item.query} label={item.sourceName}/>
                  </td>
                  <td>
                    {item.category ? (
                      <span className="ag-social-attention__tag">
                        {item.category}
                      </span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                  <td>
                    <div>{item.fileLabel}</div>
                    <div className="ag-social-attention__muted">
                      {item.file}.json
                    </div>
                  </td>
                  <td>
                    <span className="ag-social-attention__tag">
                      {item.fieldLabel}
                    </span>
                  </td>
                  <td>
                    {item.sourceName ? (
                      <span>{item.sourceName}</span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                  <td>
                    {item.status ? (
                      <span className="ag-social-attention__tag ag-social-attention__tag--strong">
                        {item.status}
                      </span>
                    ) : (
                      <span className="ag-social-attention__muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PaginationBar
        pagination={data.pagination}
        buildPageHref={(page) => buildHref("/attention", { ...baseParams, page })}
      />
    </section>
  );
}

function AttentionBoardView(props: { url: URL }) {
  const { url } = props;
  const host = useReaderHost();
  const sharedDesk = "sharedDesk" in host && host.sharedDesk===true;
  const {records} = useDecisions();
  const current = new Map<string,typeof records[number]>();
  for (const row of records) if (row.kind === 'follow' && !current.has(row.id)) current.set(row.id,row);
  const active = [...current.values()].filter(row=>row.action==='yes' || row.action==='no');
  const local = active.map(row=>[row.id,row.action,row.at]);
  const data = readQuery<AttentionBoardData>("columnSocial.attention", [
    {...Object.fromEntries(url.searchParams),local},
  ]);

  return (
    <div className="ag-social-attention">
      <header className="ag-social-attention__header">
        <div className="ag-social-attention__title-group">
          <div className="ag-social-attention__title-row">
            <h1 className="ag-social-attention__title">关注看板</h1>
            <span className="ag-social-attention__readonly-badge">来源只读</span>
          </div>
          <p className="ag-social-attention__subtitle">
            {sharedDesk ? "同一书桌中已关联的项目可查看跟踪决定。" : "跟踪决定仅存于本项目。"}来源调整仅存于本项目，不会改变上游采集计划。
          </p>
        </div>

        <div className="ag-social-attention__meta-strip">
          {data.header.week ? (
            <span className="ag-social-attention__meta-pill">
              周次 <strong>{data.header.week}</strong>
            </span>
          ) : null}
          {data.header.date ? (
            <span className="ag-social-attention__meta-pill">
              日期 <strong>{data.header.date}</strong>
            </span>
          ) : null}
          {data.header.expires ? (
            <span className="ag-social-attention__meta-pill">
              有效期至 <strong>{data.header.expires}</strong>
            </span>
          ) : null}
        </div>
      </header>

      <nav className="ag-social-attention__tabs" aria-label="关注看板分区">
        {TAB_ITEMS.map((item) => {
          const active = data.tab === item.key;
          const count = data.tabCounts[item.key];
          return (
            <a
              key={item.key}
              href={buildHref("/attention", { tab: item.key })}
              className={
                active
                  ? "ag-social-attention__tab ag-social-attention__tab--active"
                  : "ag-social-attention__tab"
              }
              aria-current={active ? "page" : undefined}
            >
              <span>{item.label}</span>
              <span className="ag-social-attention__tab-count">{count}</span>
            </a>
          );
        })}
      </nav>

      {['focus','weekly','entities'].includes(data.tab) && <div className="social-attention-choices">
        {data.weekly && <p>
          {data.weekly.preview ? <>本周已判断 {data.weekly.reviewedThisWeek} 项，优先展示 {data.weekly.items.length} 项，另可查看全部候选。</>
            : <>该周候选 {data.weekly.total} 项，已判断 {data.weekly.reviewed} 项。</>}
          最多固定 6 个轮换词。
        </p>}
        <nav className="ag-social-attention__filter-group" aria-label="关注状态">
          {(data.tab==='weekly' ? [['','本周优先'],['all','全部建议'],['pending','未处理'],['reviewed','已判断'],...['新增','加强','观察','替换','停止'].map(x=>[x,x])]
            : [['','全部状态'],['yes','人工指定'],['no','人工停止'],['pending','未判断']]).map(([state,name])=>
            <a key={state} href={buildHref('/attention',{...Object.fromEntries(url.searchParams),state,page:undefined})}
              aria-current={(url.searchParams.get('state')||'')===state?'page':undefined}
              className="ag-social-attention__chip">{name}</a>)}
          <a href="/decisions?group=follow">核对跟踪决定 ↗</a>
        </nav>
        {data.tab==='focus' && active.length>0 && <details>
          <summary>我的跟踪与停止记录 · {active.length}</summary>
          {active.map(row=><div key={row.id} className="social-entity-source">
            {row.link ? <a href={row.link}>{row.title}</a>:row.title}
            <DecisionControls kind="follow" id={row.id} title={row.title} href={row.link}/>
          </div>)}
        </details>}
      </div>}
      {data.tab === "focus" && data.focus ? (
        <FocusSection data={data.focus} />
      ) : null}
      {data.tab === "weekly" && data.weekly ? (
        <WeeklySection data={data.weekly} />
      ) : null}
      {data.tab === "entities" && data.entities ? (
        <EntitiesSection data={data.entities} />
      ) : null}
      {data.tab === "rss" && data.rss ? <SourceManager links><RssSection data={data.rss} /></SourceManager> : null}
      {data.tab === "keywords" && data.keywords ? (
        <SourceManager links={false}><KeywordsSection data={data.keywords} /></SourceManager>
      ) : null}
    </div>
  );
}

export default function Attention({ url }: AttentionProps) {
  const route = parseRoute(url.pathname);

  if (route.kind === "entity") {
    return <Dossier entityId={route.id} url={url} />;
  }

  if (route.kind === "board") {
    return <AttentionBoardView url={url} />;
  }

  return (
    <div className="ag-social-attention">
      <div className="ag-social-attention__empty">
        <p className="ag-social-attention__empty-title">页面路径不存在</p>
        <p className="ag-social-attention__empty-desc">
          当前仅支持 /attention 与 /attention/entity/:id 路由。
        </p>
        <a
          href="/attention"
          className="ag-social-attention__btn-link ag-social-attention__btn-link--primary"
        >
          返回关注看板
        </a>
      </div>
    </div>
  );
}
