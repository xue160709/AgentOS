import React, { useEffect, useMemo, useState } from "react";
import { query, usePage } from "./api";
import type { Attributes } from "../../ui/client/types";
import { DecisionControls } from "./decision-controls";
import { DiscoveryPanel, SelectionPanel, SignalMap } from "./daily";
import { RecordParts, RecordTools } from "./record-parts";

type ViewKey = "questions" | "board" | "changes" | "missions" | "map" | "methods";
type LocalViewKey = Exclude<ViewKey, "methods">;

interface LinkItem {
  title: string;
  href: string;
}

interface Row {
  id: string;
  title: string;
  day: string;
  status: string;
  description: string;
  href: string;
  inactive?: string;
  choiceVersion?: string;
  boardId?: string;
  tags?: string[];
  version?: number;
  links?: LinkItem[];
}

interface Result {
  rows: Row[];
  total: number;
  page: number;
  pages: number;
  days: string[];
  day: string;
  message?: string;
  filters: string[];
  scopes: {id:string; label:string; count:number}[];
  disciplines: string[];
  selection?: Attributes | null;
}

interface SectionItem {
  title: string;
  text: string;
}

interface EventItem {
  day: string;
  status: string;
  text: string;
}

interface Detail extends Row, Attributes {
  sections: SectionItem[];
  events: EventItem[];
  versions: LinkItem[];
}

interface PageProps {
  url: URL;
}

const VIEW_TABS: ReadonlyArray<{
  key: ViewKey;
  label: string;
  description: string;
}> = [
  { key: "questions", label: "问题追踪", description: "持续跟踪核心研究问题与验证进度" },
  { key: "board", label: "多学科研究", description: "按日期回顾跨学科洞察与观察问题" },
  { key: "changes", label: "判断变化", description: "记录关键结论的演进与版本修正" },
  { key: "missions", label: "研究任务", description: "管理专题调研与阶段性研究行动" },
  { key: "map", label: "关联地图", description: "梳理问题、判断与任务之间的脉络关联" },
  { key: "methods", label: "运行与方法", description: "查看研究工作流与运行方法" },
];

const LOCAL_VIEWS: ReadonlySet<string> = new Set([
  "questions",
  "board",
  "changes",
  "missions",
  "map",
]);

function resolveLocalView(raw: string | null): LocalViewKey {
  if (raw && LOCAL_VIEWS.has(raw)) {
    return raw as LocalViewKey;
  }
  return "questions";
}

function parseDetailId(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  const match = normalized.match(/^\/research\/([^/]+)$/);
  if (!match) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function buildResearchUrl(
  currentUrl: URL,
  updates: Record<string, string | null | undefined>,
  pathname = "/research"
): string {
  const params = new URLSearchParams(currentUrl.search);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null || value === undefined || value === "") {
      params.delete(key);
    } else {
      params.set(key, value);
    }
  }
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

function getRowHref(row: Row): string {
  if (row.href && row.href.trim().length > 0) {
    return row.href;
  }
  return `/research/${encodeURIComponent(row.id)}`;
}

type StatusTone = "active" | "success" | "warning" | "danger" | "neutral";

function getStatusTone(status: string): StatusTone {
  const s = (status || "").trim().toLowerCase();
  if (!s) return "neutral";
  if (
    /完成|已解决|已验证|通过|确认|resolved|done|completed|verified|accepted|closed/.test(s)
  ) {
    return "success";
  }
  if (
    /阻塞|暂停|搁置|驳回|否定|取消|失败|风险|blocked|rejected|cancelled|failed|paused|revoked/.test(
      s
    )
  ) {
    return "danger";
  }
  if (
    /修订|变化|更新|待定|待验证|观察|审查|草稿|changed|revised|pending|review|draft|watch|open/.test(
      s
    )
  ) {
    return "warning";
  }
  if (
    /进行|活跃|追踪|执行|探索|分析|active|running|in_progress|tracking|working/.test(s)
  ) {
    return "active";
  }
  return "neutral";
}

type BoardKind = "insight" | "question" | "other";

function classifyBoardRow(row: Row): BoardKind {
  if (row.id.includes("-ins-")) return "insight";
  if (row.id.includes("-obs-")) return "question";
  const haystack = [row.status, ...(row.tags ?? [])].join(" ").toLowerCase();
  if (/观察|问题|疑问|待查|question|observation|inquiry/.test(haystack)) {
    return "question";
  }
  if (/洞察|发现|结论|观点|判断|insight|finding|synthesis/.test(haystack)) {
    return "insight";
  }
  return "other";
}

type MapLane = "question" | "judgment" | "mission" | "other";

function classifyMapLane(row: Row): MapLane {
  if (row.href.startsWith("/research/q-")) return "question";
  if (row.href.startsWith("/research/judgment-")) return "judgment";
  if (row.href.startsWith("/research/mission-")) return "mission";
  const haystack = [row.status, row.href, ...(row.tags ?? [])].join(" ").toLowerCase();
  if (/任务|行动|执行|调研|mission|task|action/.test(haystack)) {
    return "mission";
  }
  if (/判断|结论|观点|变化|主张|judgment|change|claim|thesis|belief/.test(haystack)) {
    return "judgment";
  }
  if (/问题|追踪|观察|疑问|question|inquiry/.test(haystack)) {
    return "question";
  }
  return "other";
}

function getRowCategory(row: Row, view: LocalViewKey): string {
  if (row.tags && row.tags.length > 0 && row.tags[0].trim()) {
    return row.tags[0].trim();
  }
  switch (view) {
    case "questions":
      return "问题";
    case "board":
      return "研究";
    case "changes":
      return "判断";
    case "missions":
      return "任务";
    case "map":
      return "节点";
  }
}

function normalizeLinkKey(href: string): string {
  try {
    const parsed = new URL(href, "http://local.invalid");
    return parsed.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return href.replace(/\/+$/, "");
  }
}

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) {
    pages.push("ellipsis");
  }
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (end < total - 1) {
    pages.push("ellipsis");
  }
  pages.push(total);
  return pages;
}

function isSameTarget(href: string, currentUrl: URL): boolean {
  try {
    const target = new URL(href, currentUrl.origin);
    return target.pathname === currentUrl.pathname && target.search === currentUrl.search;
  } catch {
    return href === `${currentUrl.pathname}${currentUrl.search}`;
  }
}

interface RowCardProps {
  row: Row;
  view: LocalViewKey;
  extraClassName?: string;
}

function RowCard({ row, view, extraClassName = "" }: RowCardProps) {
  const detailHref = getRowHref(row);
  const category = getRowCategory(row, view);
  const extraTags = (row.tags ?? []).filter((tag) => tag.trim() && tag.trim() !== category);
  const links = Array.isArray(row.links) ? row.links : [];
  const tone = getStatusTone(row.status);

  return (
    <article className={`bp-card ${extraClassName}`.trim()}>
      <div className="bp-card-head">
        <div className="bp-card-meta">
          {row.day && <time className="bp-date">{row.day}</time>}
          <span className="bp-category">{category}</span>
          {typeof row.version === "number" && (
            <span className="bp-version-tag">v{row.version}</span>
          )}
        </div>
        {row.status && (
          <span className={`bp-status bp-tone-${tone}`}>{row.status}</span>
        )}
      </div>

      <h3 className="bp-card-title">
        <a
          href={detailHref}
          className="bp-card-title-link"
          data-mm-label={`查看${row.title}详情`}
        >
          {row.title}
        </a>
      </h3>

      {row.description && <p className="bp-card-desc">{row.description}</p>}

      {extraTags.length > 0 && (
        <div className="bp-tag-list" aria-label="标签">
          {extraTags.map((tag) => (
            <span key={tag} className="bp-tag">
              {tag}
            </span>
          ))}
        </div>
      )}

      {links.length > 0 && (
        <div className="bp-inline-links" aria-label="关联链接">
          {links.map((link, idx) => (
            <a
              key={`${link.href}-${idx}`}
              href={link.href}
              className="bp-inline-link"
              data-mm-label={`打开关联项 ${link.title}`}
            >
              <span className="bp-link-arrow" aria-hidden="true">
                ↗
              </span>
              <span>{link.title}</span>
            </a>
          ))}
        </div>
      )}

      {view === "questions" && row.choiceVersion && <DecisionControls kind="research" id={row.id} title={row.title}
        href={detailHref} version={row.choiceVersion} prompt=""/>}
      {view === "changes" && row.version && <DecisionControls kind="stance" id={row.id} title={row.title}
        href={detailHref} version={row.version} prompt=""/>}

      <div className="bp-card-foot">
        <a
          href={detailHref}
          className="bp-detail-link"
          data-mm-label={`进入${row.title}详情页`}
        >
          <span>查看详情</span>
          <span aria-hidden="true">→</span>
        </a>
      </div>
    </article>
  );
}

interface DaySwitcherProps {
  days: string[];
  activeDay: string;
  prominent?: boolean;
  onSelectDay: (day: string | null) => void;
}

function DaySwitcher({ days, activeDay, prominent = false, onSelectDay }: DaySwitcherProps) {
  if (days.length === 0 && !activeDay) {
    return null;
  }

  const isDescending =
    days.length >= 2 ? days[0].localeCompare(days[days.length - 1]) > 0 : true;
  const activeIndex = activeDay ? days.indexOf(activeDay) : -1;

  const olderDay =
    activeIndex >= 0
      ? isDescending
        ? days[activeIndex + 1] ?? null
        : days[activeIndex - 1] ?? null
      : null;

  const newerDay =
    activeIndex >= 0
      ? isDescending
        ? days[activeIndex - 1] ?? null
        : days[activeIndex + 1] ?? null
      : null;

  return (
    <section
      className={`bp-day-bar ${prominent ? "bp-day-bar-prominent" : ""}`.trim()}
      aria-label="按日期切换"
    >
      <div className="bp-day-bar-header">
        <div className="bp-day-bar-label">
          <span className="bp-day-bar-title">日期切换</span>
          {activeDay && <span className="bp-day-bar-current">{activeDay}</span>}
        </div>
        <div className="bp-day-nav-actions">
          <button
            type="button"
            className="bp-btn bp-btn-subtle"
            disabled={!olderDay}
            onClick={() => olderDay && onSelectDay(olderDay)}
            data-mm-label="切换到前一天"
          >
            ← 前一天
          </button>
          <button
            type="button"
            className="bp-btn bp-btn-subtle"
            disabled={!newerDay}
            onClick={() => newerDay && onSelectDay(newerDay)}
            data-mm-label="切换到后一天"
          >
            后一天 →
          </button>
          {activeDay && (
            <button
              type="button"
              className="bp-btn bp-btn-ghost"
              onClick={() => onSelectDay(null)}
              data-mm-label="查看全部日期"
            >
              全部日期
            </button>
          )}
        </div>
      </div>

      {days.length > 0 && (
        <div className="bp-day-pills" role="list">
          {days.map((d) => {
            const isActive = d === activeDay;
            return (
              <button
                key={d}
                type="button"
                className={`bp-day-pill ${isActive ? "is-active" : ""}`.trim()}
                aria-pressed={isActive}
                onClick={() => onSelectDay(d)}
                data-mm-label={`切换日期至 ${d}`}
              >
                {d}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface BoardContentProps {
  rows: Row[];
}

function BoardContent({ rows }: BoardContentProps) {
  const { insights, questions, others, groupedByDiscipline } = useMemo(() => {
    const ins: Row[] = [];
    const ques: Row[] = [];
    const oth: Row[] = [];
    const disciplineMap = new Map<string, Row[]>();

    for (const row of rows) {
      const kind = classifyBoardRow(row);
      if (kind === "insight") {
        ins.push(row);
      } else if (kind === "question") {
        ques.push(row);
      } else {
        oth.push(row);
      }
      const primary = row.tags && row.tags.length > 0 && row.tags[0].trim()
        ? row.tags[0].trim()
        : "综合研究";
      const list = disciplineMap.get(primary) ?? [];
      list.push(row);
      disciplineMap.set(primary, list);
    }

    return {
      insights: ins,
      questions: ques,
      others: oth,
      groupedByDiscipline: Array.from(disciplineMap.entries()),
    };
  }, [rows]);

  const hasTypedSplit = insights.length > 0 || questions.length > 0;

  if (!hasTypedSplit) {
    return (
      <div className="bp-board-disciplines">
        {groupedByDiscipline.map(([discipline, items]) => (
          <section key={discipline} className="bp-section-block">
            <header className="bp-section-head">
              <h2 className="bp-section-title">{discipline}</h2>
              <span className="bp-count-pill">{items.length}</span>
            </header>
            <div className="bp-card-grid">
              {items.map((row) => (
                <RowCard key={row.id} row={row} view="board" />
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="bp-board-layout">
      <div className="rp-line"><a href="#insights">研究洞察</a><a href="#leads">观察问题</a>
        <a href="#selection">选读安排</a></div>
      <div className="bp-board-columns">
        <section id="insights" className="bp-board-column" aria-label="多学科洞察">
          <header className="bp-section-head">
            <h2 className="bp-section-title">研究洞察</h2>
            <span className="bp-count-pill">{insights.length}</span>
          </header>
          {insights.length > 0 ? (
            <div className="bp-stack">
              {insights.map((row) => (
                <RowCard key={row.id} row={row} view="board" extraClassName="bp-card-insight" />
              ))}
            </div>
          ) : (
            <div className="bp-sub-empty">当前筛选下暂无洞察记录</div>
          )}
        </section>

        <section id="leads" className="bp-board-column" aria-label="观察问题">
          <header className="bp-section-head">
            <h2 className="bp-section-title">观察问题</h2>
            <span className="bp-count-pill">{questions.length}</span>
          </header>
          {questions.length > 0 ? (
            <div className="bp-stack">
              {questions.filter(row => !row.inactive).map((row) => (
                <RowCard key={row.id} row={row} view="board" extraClassName="bp-card-question" />
              ))}
              {questions.some(row => row.inactive) && <details>
                <summary>旧轮次、已回答及过期问题 · {questions.filter(row => row.inactive).length}</summary>
                {questions.filter(row => row.inactive).map(row => <RowCard key={row.id} row={row} view="board"/>)}
              </details>}
            </div>
          ) : (
            <div className="bp-sub-empty">当前筛选下暂无观察问题</div>
          )}
        </section>
      </div>

      {others.length > 0 && (
        <section className="bp-section-block" aria-label="其他多学科记录">
          <header className="bp-section-head">
            <h2 className="bp-section-title">跨学科补充记录</h2>
            <span className="bp-count-pill">{others.length}</span>
          </header>
          <div className="bp-card-grid">
            {others.map((row) => (
              <RowCard key={row.id} row={row} view="board" />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

interface ChangesContentProps {
  rows: Row[];
}

function ChangesContent({ rows }: ChangesContentProps) {
  return (
    <div className="bp-changes-stream" role="list">
      {rows.map((row) => {
        const detailHref = getRowHref(row);
        const category = getRowCategory(row, "changes");
        const tone = getStatusTone(row.status);
        const links = Array.isArray(row.links) ? row.links : [];
        const extraTags = (row.tags ?? []).filter((t) => t.trim() && t.trim() !== category);

        return (
          <article key={row.id} className="bp-change-item" role="listitem">
            <div className="bp-change-rail" aria-hidden="true">
              <span className={`bp-change-dot bp-tone-${tone}`} />
              <span className="bp-change-line" />
            </div>
            <div className="bp-card bp-change-card">
              <div className="bp-card-head">
                <div className="bp-card-meta">
                  {row.day && <time className="bp-date">{row.day}</time>}
                  <span className="bp-category">{category}</span>
                  {typeof row.version === "number" && (
                    <span className="bp-version-tag">版本 v{row.version}</span>
                  )}
                </div>
                {row.status && (
                  <span className={`bp-status bp-tone-${tone}`}>{row.status}</span>
                )}
              </div>

              <h3 className="bp-card-title">
                <a
                  href={detailHref}
                  className="bp-card-title-link"
                  data-mm-label={`查看判断变化 ${row.title}`}
                >
                  {row.title}
                </a>
              </h3>

              {row.description && <p className="bp-card-desc">{row.description}</p>}

              {extraTags.length > 0 && (
                <div className="bp-tag-list">
                  {extraTags.map((tag) => (
                    <span key={tag} className="bp-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              {links.length > 0 && (
                <div className="bp-inline-links">
                  {links.map((link, idx) => (
                    <a
                      key={`${link.href}-${idx}`}
                      href={link.href}
                      className="bp-inline-link"
                      data-mm-label={`查看关联来源 ${link.title}`}
                    >
                      <span className="bp-link-arrow" aria-hidden="true">
                        ↗
                      </span>
                      <span>{link.title}</span>
                    </a>
                  ))}
                </div>
              )}

              {row.version && <DecisionControls kind="stance" id={row.id} title={row.title}
                href={detailHref} version={row.version} prompt=""/>}

              <div className="bp-card-foot">
                <a
                  href={detailHref}
                  className="bp-detail-link"
                  data-mm-label={`查看${row.title}详情与演进`}
                >
                  <span>查看详情</span>
                  <span aria-hidden="true">→</span>
                </a>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

interface MapContentProps {
  rows: Row[];
}

function MapContent({ rows }: MapContentProps) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [laneFilter, setLaneFilter] = useState<MapLane | "all">("all");

  const graph = useMemo(() => {
    const byHref = new Map<string, Row>();
    const byId = new Map<string, Row>();
    for (const row of rows) {
      byId.set(row.id, row);
      byHref.set(normalizeLinkKey(getRowHref(row)), row);
    }

    const outgoingIds = new Map<string, Set<string>>();
    const incomingRows = new Map<string, Row[]>();
    let edgeCount = 0;

    for (const row of rows) {
      const outSet = new Set<string>();
      const links = Array.isArray(row.links) ? row.links : [];

      for (const link of links) {
        const key = normalizeLinkKey(link.href);
        const target = byHref.get(key) ?? byId.get(link.href);
        const requested = new URL(link.href, "https://reader.invalid").searchParams.get("v");
        if (target && target.id !== row.id && !outSet.has(target.id) &&
            (requested === null || String(target.version) === requested)) {
          edgeCount++;
          outSet.add(target.id);
          const list = incomingRows.get(target.id) ?? [];
          if (!list.some((item) => item.id === row.id)) {
            list.push(row);
          }
          incomingRows.set(target.id, list);
        }
      }
      outgoingIds.set(row.id, outSet);
    }

    const lanes: Record<MapLane, Row[]> = {
      question: [],
      judgment: [],
      mission: [],
      other: [],
    };

    for (const row of rows) {
      lanes[classifyMapLane(row)].push(row);
    }

    return { outgoingIds, incomingRows, lanes, edgeCount };
  }, [rows]);

  const activeFocusedId = focusedId && rows.some((r) => r.id === focusedId) ? focusedId : null;

  const connectedIds = useMemo(() => {
    if (!activeFocusedId) return null;
    const set = new Set<string>([activeFocusedId]);
    const out = graph.outgoingIds.get(activeFocusedId);
    if (out) {
      out.forEach((id) => set.add(id));
    }
    const inc = graph.incomingRows.get(activeFocusedId);
    if (inc) {
      inc.forEach((r) => set.add(r.id));
    }
    return set;
  }, [activeFocusedId, graph]);

  const laneConfigs: ReadonlyArray<{
    key: MapLane;
    label: string;
    hint: string;
  }> = [
    { key: "question", label: "问题", hint: "核心研究议题" },
    { key: "judgment", label: "判断", hint: "阶段结论与演化" },
    { key: "mission", label: "任务", hint: "调研与验证行动" },
    { key: "other", label: "关联节点", hint: "其他研究条目" },
  ];

  const visibleLanes = laneConfigs.filter((lane) => {
    if (lane.key === "other" && graph.lanes.other.length === 0) {
      return false;
    }
    if (laneFilter !== "all" && lane.key !== laneFilter) {
      return false;
    }
    return true;
  });

  const renderNodeCard = (row: Row, laneLabel: string) => {
    const detailHref = getRowHref(row);
    const links = Array.isArray(row.links) ? row.links : [];
    const incoming = graph.incomingRows.get(row.id) ?? [];
    const tone = getStatusTone(row.status);
    const isFocused = activeFocusedId === row.id;
    const isConnected = connectedIds ? connectedIds.has(row.id) : false;
    const isDimmed = Boolean(connectedIds && !isConnected);
    const category = row.tags && row.tags.length > 0 ? row.tags[0] : laneLabel;

    return (
      <article
        key={row.id}
        className={`bp-map-node ${isFocused ? "is-focused" : ""} ${
          isConnected && !isFocused ? "is-connected" : ""
        } ${isDimmed ? "is-dimmed" : ""}`.trim()}
      >
        <div className="bp-card-head">
          <div className="bp-card-meta">
            {row.day && <time className="bp-date">{row.day}</time>}
            <span className="bp-category">{category}</span>
            {typeof row.version === "number" && (
              <span className="bp-version-tag">v{row.version}</span>
            )}
          </div>
          {row.status && <span className={`bp-status bp-tone-${tone}`}>{row.status}</span>}
        </div>

        <h3 className="bp-card-title">
          <a
            href={detailHref}
            className="bp-card-title-link"
            data-mm-label={`查看关联节点 ${row.title}`}
          >
            {row.title}
          </a>
        </h3>

        {row.description && <p className="bp-card-desc">{row.description}</p>}

        {links.length > 0 && (
          <div className="bp-relation-group">
            <span className="bp-relation-label">指向关联 ({links.length})</span>
            <div className="bp-relation-list">
              {links.map((link, idx) => (
                <a
                  key={`${link.href}-${idx}`}
                  href={link.href}
                  className="bp-relation-chip bp-relation-out"
                  data-mm-label={`跳转到关联节点 ${link.title}`}
                >
                  <span aria-hidden="true">→</span>
                  <span>{link.title}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        {incoming.length > 0 && (
          <div className="bp-relation-group">
            <span className="bp-relation-label">被引用 ({incoming.length})</span>
            <div className="bp-relation-list">
              {incoming.map((source) => (
                <a
                  key={source.id}
                  href={getRowHref(source)}
                  className="bp-relation-chip bp-relation-in"
                  data-mm-label={`查看引用来源 ${source.title}`}
                >
                  <span aria-hidden="true">←</span>
                  <span>{source.title}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        <div className="bp-map-node-foot">
          <button
            type="button"
            className={`bp-btn bp-btn-subtle ${isFocused ? "is-active" : ""}`.trim()}
            onClick={() => setFocusedId(isFocused ? null : row.id)}
            data-mm-label={isFocused ? `取消高亮 ${row.title} 的关联` : `高亮 ${row.title} 的关联`}
          >
            {isFocused ? "取消聚焦" : "聚焦关联"}
          </button>
          <a
            href={detailHref}
            className="bp-detail-link"
            data-mm-label={`进入${row.title}详情`}
          >
            <span>查看详情</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </article>
    );
  };

  return (
    <div className="bp-map-container">
      <div className="bp-map-toolbar">
        <div className="bp-map-legend" aria-label="节点维度筛选">
          <button
            type="button"
            className={`bp-chip ${laneFilter === "all" ? "is-active" : ""}`.trim()}
            aria-pressed={laneFilter === "all"}
            onClick={() => setLaneFilter("all")}
            data-mm-label="显示全部关联维度"
          >
            全部 ({rows.length})
          </button>
          {laneConfigs.map((lane) => {
            const count = graph.lanes[lane.key].length;
            if (lane.key === "other" && count === 0) return null;
            return (
              <button
                key={lane.key}
                type="button"
                className={`bp-chip ${laneFilter === lane.key ? "is-active" : ""}`.trim()}
                aria-pressed={laneFilter === lane.key}
                onClick={() => setLaneFilter(lane.key)}
                data-mm-label={`只看${lane.label}节点`}
              >
                {lane.label} ({count})
              </button>
            );
          })}
        </div>

        <div className="bp-map-stats">
          <span className="bp-map-stat">关联关系 {graph.edgeCount} 条</span>
          {activeFocusedId && (
            <button
              type="button"
              className="bp-btn bp-btn-ghost"
              onClick={() => setFocusedId(null)}
              data-mm-label="清除节点关联高亮"
            >
              清除聚焦
            </button>
          )}
        </div>
      </div>

      <div
        className={`bp-map-lanes bp-map-lanes-${Math.min(visibleLanes.length, 3)}`}
      >
        {visibleLanes.map((lane) => {
          const items = graph.lanes[lane.key];
          return (
            <section
              key={lane.key}
              className={`bp-map-lane bp-lane-${lane.key}`}
              aria-label={`${lane.label}列`}
            >
              <header className="bp-lane-head">
                <div>
                  <h2 className="bp-section-title">{lane.label}</h2>
                  <p className="bp-lane-hint">{lane.hint}</p>
                </div>
                <span className="bp-count-pill">{items.length}</span>
              </header>
              {items.length > 0 ? (
                <div className="bp-stack">
                  {items.map((row) => renderNodeCard(row, lane.label))}
                </div>
              ) : (
                <div className="bp-sub-empty">当前筛选下无{lane.label}节点</div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

interface ResearchListViewProps {
  url: URL;
}

function ResearchListView({ url }: ResearchListViewProps) {
  const { push, sourceSelector } = usePage();
  const rawView = url.searchParams.get("view");
  const view = resolveLocalView(rawView);
  const queryParams = Object.fromEntries(url.searchParams);
  const result = query<Result>("list", [view, queryParams]);

  const currentQ = url.searchParams.get("q") ?? "";
  const currentStatus = url.searchParams.get("status") ?? "";
  const urlDay = url.searchParams.get("day") ?? "";

  const [searchInput, setSearchInput] = useState(currentQ);

  useEffect(() => {
    setSearchInput(currentQ);
  }, [currentQ]);

  const rows = Array.isArray(result?.rows) ? result.rows : [];
  const days = Array.isArray(result?.days) ? result.days : [];
  const filters = Array.isArray(result?.filters) ? result.filters : [];
  const activeDay = result?.day || (view === "board" ? "" : urlDay);
  const total = typeof result?.total === "number" ? result.total : rows.length;
  const currentPage = typeof result?.page === "number" && result.page > 0 ? result.page : 1;
  const totalPages = typeof result?.pages === "number" && result.pages > 0 ? result.pages : 1;
  const activeTabInfo = VIEW_TABS.find((t) => t.key === view) ?? VIEW_TABS[0];

  const scope = url.searchParams.get("scope");
  const discipline = url.searchParams.get("discipline");
  const extras = [["from","提出日期"],["updated","更新日期"],["direction","方向"]]
    .filter(([key]) => url.searchParams.get(key));
  const hasActiveFilters = Boolean(currentQ || currentStatus || urlDay || scope || discipline || extras.length);

  const navigateWith = (updates: Record<string, string | null | undefined>) => {
    push(buildResearchUrl(url, { view, ...updates }, "/research"));
  };

  const handleSearchSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    navigateWith({ q: searchInput.trim() || null, page: null });
  };

  const handleClearSearch = () => {
    setSearchInput("");
    if (currentQ) {
      navigateWith({ q: null, page: null });
    }
  };

  const handleResetAll = () => {
    setSearchInput("");
    push(`/research?view=${view}`);
  };

  const pageNumbers = useMemo(
    () => buildPageNumbers(currentPage, totalPages),
    [currentPage, totalPages]
  );

  return (
    <div className="board-page">
      <header className="bp-topbar">
        <div className="bp-topbar-inner">
          <div className="bp-brand">
            <h1 className="bp-title">研究工作台</h1>
            <p className="bp-subtitle">{activeTabInfo.description}</p>
          </div>
          {sourceSelector && (
            <div className="bp-source-slot" aria-label="数据源选择">
              {sourceSelector}
            </div>
          )}
        </div>

        <nav className="bp-tabs" aria-label="研究视图切换">
          {VIEW_TABS.map((tab) => {
            const isMethods = tab.key === "methods";
            const isActive = !isMethods && tab.key === view;
            const href = isMethods ? "/research?view=methods" : `/research?view=${tab.key}`;
            return (
              <a
                key={tab.key}
                href={href}
                className={`bp-tab ${isActive ? "is-active" : ""}`.trim()}
                aria-current={isActive ? "page" : undefined}
                data-mm-label={`切换到${tab.label}`}
              >
                {tab.label}
              </a>
            );
          })}
        </nav>
      </header>

      <main className="bp-main">
        <section className="bp-controls" aria-label="筛选与检索">
          <form className="bp-search-form" onSubmit={handleSearchSubmit} role="search">
            <div className="bp-search-box">
              <input
                type="search"
                className="bp-search-input"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={`在${activeTabInfo.label}中搜索标题、描述或关键词…`}
                aria-label="搜索研究内容"
                data-mm-label="搜索研究内容输入框"
              />
              {searchInput && (
                <button
                  type="button"
                  className="bp-search-clear"
                  onClick={handleClearSearch}
                  data-mm-label="清空搜索关键词"
                >
                  ×
                </button>
              )}
            </div>
            <button
              type="submit"
              className="bp-btn bp-btn-primary"
              data-mm-label="执行搜索"
            >
              搜索
            </button>
          </form>

          <div className="bp-filter-row">
            {filters.length > 0 && (
              <div className="bp-status-filters" role="group" aria-label="按状态筛选">
                <button
                  type="button"
                  className={`bp-chip ${!currentStatus ? "is-active" : ""}`.trim()}
                  aria-pressed={!currentStatus}
                  onClick={() => navigateWith({ status: null, page: null })}
                  data-mm-label="筛选全部状态"
                >
                  全部状态
                </button>
                {filters.map((statusOption) => {
                  const isSelected = currentStatus === statusOption;
                  return (
                    <button
                      key={statusOption}
                      type="button"
                      className={`bp-chip ${isSelected ? "is-active" : ""}`.trim()}
                      aria-pressed={isSelected}
                      onClick={() =>
                        navigateWith({
                          status: isSelected ? null : statusOption,
                          page: null,
                        })
                      }
                      data-mm-label={`按状态筛选 ${statusOption}`}
                    >
                      {statusOption}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="bp-result-summary">
              <span className="bp-total-text">共 {total} 条记录</span>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="bp-btn bp-btn-ghost"
                  onClick={handleResetAll}
                  data-mm-label="重置全部筛选条件"
                >
                  重置筛选
                </button>
              )}
            </div>
          </div>
        </section>

        {(view === "board" || days.length > 0 || Boolean(activeDay)) && (
          <DaySwitcher
            days={days}
            activeDay={activeDay}
            prominent={view === "board"}
            onSelectDay={(nextDay) => navigateWith({ day: nextDay, from:null, discipline:null, page:null })}
          />
        )}

        {!!extras.length && <div className="rp-line">{extras.map(([key,label]) =>
          <button type="button" className="bp-btn bp-btn-subtle" key={key} onClick={() => navigateWith({[key]:null,page:null})}>
            {label} · {url.searchParams.get(key)} ×
          </button>)}</div>}
        {!!result?.scopes?.length && <div className="rp-line" role="group" aria-label="研究范围">
          <button className="bp-btn" type="button" aria-pressed={!scope} onClick={() => navigateWith({scope:null,page:null})}>全部范围</button>
          {result.scopes.map(option => <button key={option.id} type="button" className="bp-btn"
            aria-pressed={scope === option.id} disabled={!option.count && scope !== option.id}
            onClick={() => navigateWith({scope:scope === option.id ? null : option.id,page:null})}>
            {option.label} {option.count}
          </button>)}
        </div>}
        {view === "board" && !!result?.disciplines?.length && <div className="rp-line" role="group" aria-label="学科筛选">
          <button className="bp-btn" type="button" aria-pressed={!discipline}
            onClick={() => navigateWith({discipline:null,page:null})}>全部学科</button>
          {result.disciplines.map(value => <button key={value} type="button" className="bp-btn" aria-pressed={discipline === value}
            onClick={() => navigateWith({discipline:discipline === value ? null : value, page:null})}>{value}</button>)}
        </div>}

        {result?.message && (
          <div className="bp-notice" role="status">
            {result.message}
          </div>
        )}

        {rows.length === 0 ? (
          <section className="bp-empty" aria-label="暂无数据">
            <h2 className="bp-empty-title">暂无匹配的{activeTabInfo.label}记录</h2>
            <p className="bp-empty-desc">
              {hasActiveFilters
                ? "可以尝试调整搜索词、状态或切换其他日期。"
                : "当前视图下还没有可展示的研究条目。"}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                className="bp-btn bp-btn-subtle"
                onClick={handleResetAll}
                data-mm-label="清除当前筛选条件"
              >
                清除筛选条件
              </button>
            )}
          </section>
        ) : view === "board" ? (
          <BoardContent rows={rows} />
        ) : view === "changes" ? (
          <ChangesContent rows={rows} />
        ) : view === "map" ? (
          <MapContent rows={rows.map(row => ({...row, id:row.href}))} />
        ) : view === "missions" ? (
          <div className="bp-missions-grid">
            {rows.map((row) => (
              <RowCard
                key={row.id}
                row={row}
                view="missions"
                extraClassName="bp-card-mission"
              />
            ))}
          </div>
        ) : (
          <div className="bp-card-grid">
            {rows.map((row) => (
              <RowCard key={row.id} row={row} view={view} />
            ))}
          </div>
        )}

        {view === "board" && <SelectionPanel key={activeDay} selection={result.selection ?? null} all={url.searchParams.get("all") === "1"}/>}
        {view === "missions" && <DiscoveryPanel/>}
        {totalPages > 1 && (
          <nav className="bp-pagination" aria-label="分页导航">
            <button
              type="button"
              className="bp-btn bp-btn-subtle"
              disabled={currentPage <= 1}
              onClick={() => navigateWith({ page: String(currentPage - 1) })}
              data-mm-label="上一页"
            >
              ← 上一页
            </button>

            <div className="bp-page-numbers">
              {pageNumbers.map((item, idx) =>
                item === "ellipsis" ? (
                  <span key={`e-${idx}`} className="bp-page-ellipsis" aria-hidden="true">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    className={`bp-page-btn ${item === currentPage ? "is-active" : ""}`.trim()}
                    aria-current={item === currentPage ? "page" : undefined}
                    onClick={() => navigateWith({ page: String(item) })}
                    data-mm-label={`跳转到第 ${item} 页`}
                  >
                    {item}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              className="bp-btn bp-btn-subtle"
              disabled={currentPage >= totalPages}
              onClick={() => navigateWith({ page: String(currentPage + 1) })}
              data-mm-label="下一页"
            >
              下一页 →
            </button>
          </nav>
        )}
      </main>
    </div>
  );
}

interface ResearchDetailViewProps {
  id: string;
  url: URL;
}

function ResearchDetailView({ id, url }: ResearchDetailViewProps) {
  const { push, back, hasOrigin, sourceSelector } = usePage();
  const detail = query<Detail | null>("detail", [id, Object.fromEntries(url.searchParams)]);

  const handleBack = () => {
    if (hasOrigin) {
      back();
    } else {
      push("/research");
    }
  };

  if (!detail) {
    return (
      <div className="board-page">
        <header className="bp-topbar bp-detail-topbar">
          <div className="bp-topbar-inner">
            <div className="bp-detail-nav">
              <button
                type="button"
                className="bp-btn bp-btn-subtle"
                onClick={handleBack}
                data-mm-label="返回研究列表"
              >
                ← 返回
              </button>
              <a
                href="/research"
                className="bp-breadcrumb-link"
                data-mm-label="回到研究工作台"
              >
                研究工作台
              </a>
            </div>
            {sourceSelector && (
              <div className="bp-source-slot" aria-label="数据源选择">
                {sourceSelector}
              </div>
            )}
          </div>
        </header>

        <main className="bp-main">
          <section className="bp-empty" aria-label="未找到详情">
            <h1 className="bp-empty-title">未找到该研究条目</h1>
            <p className="bp-empty-desc">条目可能已被移除或当前数据源中不存在该标识。</p>
            <button
              type="button"
              className="bp-btn bp-btn-primary"
              onClick={handleBack}
              data-mm-label="返回研究工作台"
            >
              返回研究列表
            </button>
          </section>
        </main>
      </div>
    );
  }

  const sections = detail.question ? [] : Array.isArray(detail.sections) ?
    detail.sections.filter(row => !detail.validation || row.title !== "验证标准") : [];
  const events = !detail.question && !detail.validation && Array.isArray(detail.events) ? detail.events : [];
  const versions = Array.isArray(detail.versions) ? detail.versions : [];
  const links = Array.isArray(detail.links) ? detail.links : [];
  const tags = Array.isArray(detail.tags) ? detail.tags : [];
  const tone = getStatusTone(detail.status);

  return (
    <div className="board-page">
      <header className="bp-topbar bp-detail-topbar">
        <div className="bp-topbar-inner">
          <div className="bp-detail-nav">
            <button
              type="button"
              className="bp-btn bp-btn-subtle"
              onClick={handleBack}
              data-mm-label="返回上一页"
            >
              ← 返回
            </button>
            <nav className="bp-breadcrumb" aria-label="位置导航">
              <a
                href="/research"
                className="bp-breadcrumb-link"
                data-mm-label="前往研究工作台"
              >
                研究工作台
              </a>
              <span className="bp-breadcrumb-sep" aria-hidden="true">
                /
              </span>
              <span className="bp-breadcrumb-current">{detail.title}</span>
            </nav>
          </div>
          {sourceSelector && (
            <div className="bp-source-slot" aria-label="数据源选择">
              {sourceSelector}
            </div>
          )}
        </div>
      </header>

      <main className="bp-main bp-detail-layout">
        <div className="bp-detail-primary">
          <section className="bp-detail-hero">
            <div className="bp-detail-meta-bar">
              {detail.day && <time className="bp-date">{detail.day}</time>}
              {detail.status && (
                <span className={`bp-status bp-tone-${tone}`}>{detail.status}</span>
              )}
              {typeof detail.version === "number" && (
                <span className="bp-version-tag">正在查看 v{detail.version}{detail.current > detail.version ? " · 历史版本" : " · 最新"}</span>
              )}
            </div>

            <h1 className="bp-detail-title">{detail.title}</h1>

            {detail.description && (
              <p className="bp-detail-summary">{detail.description}</p>
            )}

            {tags.length > 0 && (
              <div className="bp-tag-list" aria-label="条目分类与标签">
                {tags.map((tag) => (
                  <span key={tag} className="bp-tag">
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </section>

          {sections.length > 0 && (
            <div className="bp-detail-sections">
              {sections.map((section, idx) => (
                <section
                  key={`${section.title}-${idx}`}
                  id={`bp-section-${idx}`}
                  className="bp-doc-section"
                >
                  <h2 className="bp-doc-section-title">{section.title}</h2>
                  <div className="bp-doc-section-body">{section.text}</div>
                </section>
              ))}
            </div>
          )}

          {events.length > 0 && (
            <section className="bp-doc-section" aria-label="进展时间线">
              <header className="bp-section-head">
                <h2 className="bp-doc-section-title">进展时间线</h2>
                <span className="bp-count-pill">{events.length}</span>
              </header>
              <ol className="bp-timeline">
                {events.map((ev, idx) => {
                  const evTone = getStatusTone(ev.status);
                  return (
                    <li key={`${ev.day}-${ev.status}-${idx}`} className="bp-timeline-item">
                      <div className="bp-timeline-rail" aria-hidden="true">
                        <span className={`bp-timeline-dot bp-tone-${evTone}`} />
                        {idx < events.length - 1 && <span className="bp-timeline-line" />}
                      </div>
                      <div className="bp-timeline-body">
                        <div className="bp-timeline-head">
                          {ev.day && <time className="bp-date">{ev.day}</time>}
                          {ev.status && (
                            <span className={`bp-status bp-tone-${evTone}`}>{ev.status}</span>
                          )}
                        </div>
                        <p className="bp-timeline-text">{ev.text}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          <RecordParts detail={detail}/>
          <RecordTools readerId={id} detail={detail}/>
        </div>

        <aside className="bp-detail-aside" aria-label="条目信息与关联">
          {versions.length > 0 && (
            <section className="bp-side-panel">
              <header className="bp-side-head">
                <h2 className="bp-side-title">版本切换</h2>
                <span className="bp-count-pill">{versions.length}</span>
              </header>
              <ul className="bp-version-list">
                {versions.map((ver, idx) => {
                  const isCurrent = ver.href === detail.href || isSameTarget(ver.href, url);
                  return (
                    <li key={`${ver.href}-${idx}`}>
                      <a
                        href={ver.href}
                        className={`bp-version-link ${isCurrent ? "is-active" : ""}`.trim()}
                        aria-current={isCurrent ? "page" : undefined}
                        data-mm-label={`切换到版本 ${ver.title}`}
                      >
                        <span className="bp-version-link-title">{ver.title}</span>
                        {isCurrent && <span className="bp-version-current">当前</span>}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {links.length > 0 && (
            <section className="bp-side-panel">
              <header className="bp-side-head">
                <h2 className="bp-side-title">来源与关联链接</h2>
                <span className="bp-count-pill">{links.length}</span>
              </header>
              <ul className="bp-source-list">
                {links.map((link, idx) => (
                  <li key={`${link.href}-${idx}`}>
                    <a
                      href={link.href}
                      className="bp-source-link"
                      data-mm-label={`打开来源链接 ${link.title}`}
                    >
                      <span className="bp-source-link-title">{link.title}</span>
                      <span className="bp-link-arrow" aria-hidden="true">
                        ↗
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {sections.length > 1 && (
            <section className="bp-side-panel">
              <header className="bp-side-head">
                <h2 className="bp-side-title">章节目录</h2>
              </header>
              <ol className="bp-toc-list">
                {sections.map((section, idx) => (
                  <li key={`${section.title}-${idx}`}>
                    <a
                      href={`#bp-section-${idx}`}
                      className="bp-toc-link"
                      data-mm-label={`跳转到章节 ${section.title}`}
                    >
                      {section.title}
                    </a>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </aside>
      </main>
    </div>
  );
}

export default function ResearchPage({ url }: PageProps) {
  const detailId = parseDetailId(url.pathname);
  if (detailId) {
    return <ResearchDetailView id={detailId} url={url} />;
  }
  const params = url.searchParams;
  if (params.get("view") === "map" && (params.has("signal") || params.has("item") || params.has("story"))) {
    return <SignalMap story={params.get("story") || ""} day={params.get("day") || ""} signal={params.get("signal") || ""} item={params.get("item") || ""}/>;
  }
  return <ResearchListView url={url} />;
}
