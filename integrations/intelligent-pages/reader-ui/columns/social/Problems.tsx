import VerifiedProblem from './VerifiedProblem'
import type { Attributes } from '../../ui/client/types'
import type { ReactElement } from "react";
import { readQuery } from "../../ui/runtime/client-query";
import "./problems.css";

type StatusTone =
  | "active"
  | "waiting"
  | "positive"
  | "stopped"
  | "warning"
  | "neutral";

interface ProblemListItem {
  problem_id: string;
  latest_version: number | null;
  version_count: number;
  saved_at: string | null;
  valid: boolean;
  integrity_error: string | null;
  current_question: string | null;
  original_question: string | null;
  decision: string | null;
  decision_label: string;
  status: string | null;
  status_label: string;
  status_tone: StatusTone;
  reason: string | null;
  next_review: string | null;
  frozen_as_of: string | null;
}

interface ProblemsListResponse {
  mode: "list";
  ok: boolean;
  error_code: string | null;
  error_message: string | null;
  items: ProblemListItem[];
  total_count: number;
  loaded_count: number;
  skipped_invalid_entries: number;
  truncated: boolean;
  query_limit: number;
  queries_used: number;
  notice: string | null;
}

interface ProblemRecordView {
  problem_id: string;
  original_question: string | null;
  current_question: string | null;
  frozen_as_of: string | null;
  origin_mode: string | null;
  origin_mode_label: string;
  gap_kind: string | null;
  gap_kind_label: string;
  decision: string | null;
  decision_label: string;
  status: string | null;
  status_label: string;
  status_tone: StatusTone;
  reason: string | null;
  next_review: string | null;
  waiting_condition: string | null;
  stop_conditions: string[];
  next_step: string | null;
}

interface ProblemVersionDetail {
  checked?: Attributes;
  problem_id: string;
  version: number;
  base_version: number;
  saved_at: string | null;
  valid: boolean;
  integrity_error: string | null;
  record: ProblemRecordView | null;
}

interface ProblemVersionSummary {
  version: number;
  base_version: number;
  saved_at: string | null;
  loaded: boolean;
  valid: boolean;
  integrity_error: string | null;
  decision: string | null;
  decision_label: string;
  status: string | null;
  status_label: string;
  status_tone: StatusTone;
  reason: string | null;
  current_question: string | null;
}

interface ProblemDetailResponse {
  mode: "detail";
  ok: boolean;
  error_code: string | null;
  error_message: string | null;
  problem_id: string | null;
  requested_version: number | null;
  latest_version: number | null;
  version_count: number;
  current: ProblemVersionDetail | null;
  previous_summary: ProblemVersionSummary | null;
  versions: ProblemVersionSummary[];
  truncated: boolean;
  query_limit: number;
  queries_used: number;
  notice: string | null;
}

type ParsedRoute =
  | { kind: "list" }
  | { kind: "detail"; id: string; version: number | null }
  | { kind: "invalid"; reason: string };

const PROBLEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const VERSION_PARAM_PATTERN = /^\d{1,8}$/;
const UNSAFE_PATH_PATTERN = /(?:\\|\.\.|%2e|%2f|%5c|%00|\0)/i;

function parseDiscoveryRoute(url: URL): ParsedRoute {
  const rawPathname = url.pathname;
  if (UNSAFE_PATH_PATTERN.test(rawPathname)) {
    return {
      kind: "invalid",
      reason: "链接包含不被允许的路径字符或遍历片段，已拒绝访问。",
    };
  }

  const trimmed =
    rawPathname.length > 1 && rawPathname.endsWith("/")
      ? rawPathname.slice(0, -1)
      : rawPathname;

  if (trimmed === "/discovery") {
    if (url.searchParams.has("v")) {
      return {
        kind: "invalid",
        reason: "问题列表链接不支持版本号参数，请从具体问题详情查看历史版本。",
      };
    }
    return { kind: "list" };
  }

  if (!trimmed.startsWith("/discovery/")) {
    return {
      kind: "invalid",
      reason: "链接不在主动问题回查路径范围内，已拒绝访问。",
    };
  }

  const remainder = trimmed.slice("/discovery/".length);
  if (remainder.includes("/") || !PROBLEM_ID_PATTERN.test(remainder)) {
    return {
      kind: "invalid",
      reason:
        "问题标识格式无效（仅支持字母、数字、下划线和连字符，且不允许子路径），已拒绝访问。",
    };
  }

  const versionParams = url.searchParams.getAll("v");
  if (versionParams.length > 1) {
    return {
      kind: "invalid",
      reason: "版本号参数重复，已拒绝该链接。",
    };
  }

  let version: number | null = null;
  const rawVersion = versionParams[0];
  if (rawVersion !== undefined) {
    if (!VERSION_PARAM_PATTERN.test(rawVersion)) {
      return {
        kind: "invalid",
        reason: "版本号参数必须为从 1 开始的正整数，已拒绝该链接。",
      };
    }
    const parsed = Number(rawVersion);
    if (!Number.isInteger(parsed) || parsed < 1) {
      return {
        kind: "invalid",
        reason: "版本号参数必须大于等于 1，已拒绝该链接。",
      };
    }
    version = parsed;
  }

  return { kind: "detail", id: remainder, version };
}

function getToneClass(tone: StatusTone): string {
  switch (tone) {
    case "waiting":
      return "ag-social-pb__badge--waiting";
    case "warning":
      return "ag-social-pb__badge--warning";
    case "stopped":
      return "ag-social-pb__badge--stopped";
    case "positive":
      return "ag-social-pb__badge--positive";
    default:
      return "";
  }
}

function buildDetailHref(problemId: string, version: number | null): string {
  const safeId = encodeURIComponent(problemId);
  if (version === null) {
    return `/discovery/${safeId}`;
  }
  return `/discovery/${safeId}?v=${String(version)}`;
}

function formatTextOrFallback(value: string | null, fallback: string): string {
  return value && value.length > 0 ? value : fallback;
}

function computeChanges(
  current: ProblemRecordView,
  previous: ProblemVersionSummary | null,
): string[] {
  if (!previous || !previous.loaded || !previous.valid) {
    return [];
  }
  const changes: string[] = [];
  if (previous.decision_label !== current.decision_label) {
    changes.push(
      `处置由「${previous.decision_label}」调整为「${current.decision_label}」`,
    );
  }
  if (previous.status_label !== current.status_label) {
    changes.push(
      `状态由「${previous.status_label}」变更为「${current.status_label}」`,
    );
  }
  if (
    previous.current_question &&
    current.current_question &&
    previous.current_question !== current.current_question
  ) {
    changes.push("待核问题表述较上一版本有所修订");
  }
  return changes;
}

function InvalidLinkView({ reason }: { reason: string }): ReactElement {
  return (
    <section className="ag-social-pb" aria-label="主动问题历史回查">
      <div className="ag-social-pb__empty" role="alert">
        <h1 className="ag-social-pb__empty-title">链接无效或已被拒绝</h1>
        <p className="ag-social-pb__empty-desc">{reason}</p>
        <a className="ag-social-pb__back-link" href="/discovery">
          返回问题列表
        </a>
      </div>
    </section>
  );
}

function ProblemListView(): ReactElement {
  const data = readQuery<ProblemsListResponse>("columnSocial.problems", [
    null,
    null,
  ]);

  if (!data.ok) {
    return (
      <section className="ag-social-pb" aria-label="主动问题历史回查">
        <header className="ag-social-pb__header">
          <div className="ag-social-pb__title-group">
            <h1 className="ag-social-pb__title">主动问题历史回查</h1>
            <p className="ag-social-pb__subtitle">只读回溯已登记问题及其处置演进</p>
          </div>
        </header>
        <div className="ag-social-pb__empty" role="alert">
          <h2 className="ag-social-pb__empty-title">无法加载问题列表</h2>
          <p className="ag-social-pb__empty-desc">
            {data.error_message ?? "当前无法读取问题历史数据。"}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="ag-social-pb" aria-label="主动问题历史回查">
      <header className="ag-social-pb__header">
        <div className="ag-social-pb__title-group">
          <h1 className="ag-social-pb__title">主动问题历史回查</h1>
          <p className="ag-social-pb__subtitle">
            只读查看已登记的待核问题、历次处置原因、下一步安排与停止条件
          </p>
        </div>
        <div className="ag-social-pb__header-meta">
          <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
            已加载 {data.loaded_count} / {data.total_count} 项
          </span>
        </div>
      </header>

      {data.notice ? (
        <div
          className="ag-social-pb__banner ag-social-pb__banner--warning"
          role="status"
        >
          <span className="ag-social-pb__banner-title">查询范围提示</span>
          <p className="ag-social-pb__banner-text">{data.notice}</p>
        </div>
      ) : null}

      {data.items.length === 0 ? (
        <div className="ag-social-pb__empty">
          <h2 className="ag-social-pb__empty-title">暂无已登记问题</h2>
          <p className="ag-social-pb__empty-desc">
            当前目录下没有可供回查的主动问题记录。
          </p>
        </div>
      ) : (
        <ul className="ag-social-pb__list">
          {data.items.map((item) => (
            <li key={item.problem_id} className="ag-social-pb__list-item">
              <a
                className="ag-social-pb__list-link"
                href={buildDetailHref(item.problem_id, null)}
              >
                <div className="ag-social-pb__item-top">
                  <div className="ag-social-pb__item-badges">
                    <span className="ag-social-pb__badge ag-social-pb__badge--mono">
                      {item.problem_id}
                    </span>
                    <span
                      className={`ag-social-pb__badge ${getToneClass(item.status_tone)}`}
                    >
                      {item.status_label}
                    </span>
                    <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
                      处置：{item.decision_label}
                    </span>
                  </div>
                  <span className="ag-social-pb__item-time">
                    {item.saved_at ? `更新于 ${item.saved_at}` : "未记录更新时间"}
                  </span>
                </div>

                <h2 className="ag-social-pb__item-question">
                  {item.valid
                    ? formatTextOrFallback(
                        item.current_question ?? item.original_question,
                        "未填写待核问题表述",
                      )
                    : item.integrity_error ?? "该条目的最新版本校验未通过"}
                </h2>

                {item.valid ? (
                  <p className="ag-social-pb__item-reason">
                    处置原因：{formatTextOrFallback(item.reason, "未填写处置原因")}
                  </p>
                ) : null}

                <div className="ag-social-pb__item-footer">
                  <span>
                    {item.latest_version !== null
                      ? `最新版本：第 ${item.latest_version} 版（共 ${item.version_count} 版）`
                      : "暂无有效版本"}
                  </span>
                  {item.frozen_as_of ? (
                    <span>信息截至：{item.frozen_as_of}</span>
                  ) : null}
                  {item.next_review ? (
                    <span>下次复核：{item.next_review}</span>
                  ) : null}
                </div>
              </a>
            </li>
          ))}
        </ul>
      )}

      <footer className="ag-social-pb__footer-note">
        <span>只读视图 · 仅展示必要处置字段</span>
        <span>
          本批查询 {data.queries_used} / {data.query_limit} 次
        </span>
      </footer>
    </section>
  );
}

function ProblemDetailView({
  id,
  version,
}: {
  id: string;
  version: number | null;
}): ReactElement {
  const data = readQuery<ProblemDetailResponse>("columnSocial.problems", [
    id,
    version,
  ]);

  if (!data.ok || !data.current) {
    return (
      <section className="ag-social-pb" aria-label="主动问题详情">
        <header className="ag-social-pb__header">
          <div className="ag-social-pb__title-group">
            <h1 className="ag-social-pb__title">问题详情不可用</h1>
            <p className="ag-social-pb__subtitle">标识：{id}</p>
          </div>
          <a className="ag-social-pb__back-link" href="/discovery">
            ← 返回问题列表
          </a>
        </header>
        <div className="ag-social-pb__empty" role="alert">
          <h2 className="ag-social-pb__empty-title">无法展示该问题版本</h2>
          <p className="ag-social-pb__empty-desc">
            {data.error_message ?? "未找到对应记录或数据未通过完整性校验。"}
          </p>
          <div className="ag-social-pb__nav-links">
            <a className="ag-social-pb__back-link" href="/discovery">
              返回问题列表
            </a>
            {data.latest_version !== null ? (
              <a
                className="ag-social-pb__back-link"
                href={buildDetailHref(id, data.latest_version)}
              >
                查看最新版本（第 {data.latest_version} 版）
              </a>
            ) : null}
          </div>
        </div>
      </section>
    );
  }

  const current = data.current;
  if (current.checked) return <VerifiedProblem item={current.checked} />;
  const record = current.record;
  const isLatest =
    data.latest_version !== null && current.version === data.latest_version;
  const changes = record ? computeChanges(record, data.previous_summary) : [];
  const questionChanged =
    record !== null &&
    record.original_question !== null &&
    record.current_question !== null &&
    record.original_question !== record.current_question;

  return (
    <article className="ag-social-pb" aria-label="主动问题详情">
      <header className="ag-social-pb__header">
        <div className="ag-social-pb__title-group">
          <div className="ag-social-pb__item-badges">
            <span className="ag-social-pb__badge ag-social-pb__badge--mono">
              {current.problem_id}
            </span>
            <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
              第 {current.version} 版 / 共 {data.version_count} 版
              {isLatest ? "（最新）" : "（历史快照）"}
            </span>
            {record ? (
              <span
                className={`ag-social-pb__badge ${getToneClass(record.status_tone)}`}
              >
                {record.status_label}
              </span>
            ) : (
              <span className="ag-social-pb__badge ag-social-pb__badge--warning">
                校验异常
              </span>
            )}
          </div>
          <h1 className="ag-social-pb__title">
            {record
              ? formatTextOrFallback(
                  record.current_question ?? record.original_question,
                  "未填写待核问题表述",
                )
              : "当前版本未通过一致性校验"}
          </h1>
          <p className="ag-social-pb__subtitle">
            {current.base_version === 0
              ? "初始登记版本"
              : `基于第 ${current.base_version} 版修订`}
            {current.saved_at ? ` · 保存于 ${current.saved_at}` : ""}
          </p>
        </div>
        <div className="ag-social-pb__header-meta">
          {!isLatest && data.latest_version !== null ? (
            <a
              className="ag-social-pb__back-link"
              href={buildDetailHref(current.problem_id, data.latest_version)}
            >
              回到最新版本
            </a>
          ) : null}
          <a className="ag-social-pb__back-link" href="/discovery">
            ← 返回问题列表
          </a>
        </div>
      </header>

      {data.notice ? (
        <div
          className="ag-social-pb__banner ag-social-pb__banner--warning"
          role="status"
        >
          <span className="ag-social-pb__banner-title">查询批次提示</span>
          <p className="ag-social-pb__banner-text">{data.notice}</p>
        </div>
      ) : null}

      {!current.valid || !record ? (
        <div
          className="ag-social-pb__banner ag-social-pb__banner--warning"
          role="alert"
        >
          <span className="ag-social-pb__banner-title">版本一致性校验未通过</span>
          <p className="ag-social-pb__banner-text">
            {current.integrity_error ??
              "该版本记录与编号或问题标识不匹配，已阻止展示。"}
          </p>
        </div>
      ) : (
        <>
          <section className="ag-social-pb__section" aria-label="本次处置与原因">
            <div className="ag-social-pb__section-header">
              <h2 className="ag-social-pb__section-title">本次处置与原因</h2>
              <div className="ag-social-pb__disposition-bar">
                <span className="ag-social-pb__badge">
                  处置：{record.decision_label}
                </span>
                <span
                  className={`ag-social-pb__badge ${getToneClass(record.status_tone)}`}
                >
                  状态：{record.status_label}
                </span>
              </div>
            </div>

            <p className="ag-social-pb__prose">
              {formatTextOrFallback(record.reason, "该版本未填写处置原因。")}
            </p>

            {changes.length > 0 ? (
              <div className="ag-social-pb__diff-box">
                <span>较第 {current.base_version} 版变化：</span>
                <ul className="ag-social-pb__diff-list">
                  {changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section className="ag-social-pb__section" aria-label="待核问题">
            <div className="ag-social-pb__section-header">
              <h2 className="ag-social-pb__section-title">待核问题</h2>
              {questionChanged ? (
                <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
                  表述较初始登记有演进
                </span>
              ) : null}
            </div>

            <div className="ag-social-pb__field-group">
              <div>
                <span className="ag-social-pb__field-label">当前待核问题</span>
                <p className="ag-social-pb__prose">
                  {formatTextOrFallback(
                    record.current_question,
                    "未记录当前待核问题。",
                  )}
                </p>
              </div>
              <div>
                <span className="ag-social-pb__field-label">原始登记问题</span>
                <p className="ag-social-pb__prose ag-social-pb__prose--secondary">
                  {formatTextOrFallback(
                    record.original_question,
                    "未记录原始登记问题。",
                  )}
                </p>
              </div>
            </div>
          </section>

          <div className="ag-social-pb__grid">
            <section className="ag-social-pb__section" aria-label="下一步与等待条件">
              <div className="ag-social-pb__section-header">
                <h2 className="ag-social-pb__section-title">下一步与复核安排</h2>
              </div>
              <div className="ag-social-pb__field-group">
                <div>
                  <span className="ag-social-pb__field-label">下一步</span>
                  <p className="ag-social-pb__prose">
                    {formatTextOrFallback(record.next_step, "暂未指定下一步行动。")}
                  </p>
                </div>
                <div>
                  <span className="ag-social-pb__field-label">等待条件</span>
                  <p className="ag-social-pb__prose ag-social-pb__prose--secondary">
                    {formatTextOrFallback(
                      record.waiting_condition,
                      "当前无附加等待条件。",
                    )}
                  </p>
                </div>
                <div>
                  <span className="ag-social-pb__field-label">下次复核</span>
                  <p className="ag-social-pb__prose ag-social-pb__prose--secondary">
                    {formatTextOrFallback(record.next_review, "未约定复核时间。")}
                  </p>
                </div>
              </div>
            </section>

            <section className="ag-social-pb__section" aria-label="停止条件">
              <div className="ag-social-pb__section-header">
                <h2 className="ag-social-pb__section-title">停止条件</h2>
                <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
                  {record.stop_conditions.length} 条
                </span>
              </div>
              {record.stop_conditions.length > 0 ? (
                <ul className="ag-social-pb__bullet-list">
                  {record.stop_conditions.map((cond, index) => (
                    <li key={`${String(index)}-${cond}`}>{cond}</li>
                  ))}
                </ul>
              ) : (
                <p className="ag-social-pb__prose ag-social-pb__prose--secondary">
                  未登记明确的停止条件。
                </p>
              )}
            </section>
          </div>

          <section className="ag-social-pb__section" aria-label="登记属性">
            <div className="ag-social-pb__section-header">
              <h2 className="ag-social-pb__section-title">登记属性</h2>
            </div>
            <dl className="ag-social-pb__meta-grid">
              <div className="ag-social-pb__meta-item">
                <dt>来源模式</dt>
                <dd>{record.origin_mode_label}</dd>
              </div>
              <div className="ag-social-pb__meta-item">
                <dt>缺口类型</dt>
                <dd>{record.gap_kind_label}</dd>
              </div>
              <div className="ag-social-pb__meta-item">
                <dt>信息截至</dt>
                <dd>{formatTextOrFallback(record.frozen_as_of, "未注明")}</dd>
              </div>
              <div className="ag-social-pb__meta-item">
                <dt>版本保存时间</dt>
                <dd>{formatTextOrFallback(current.saved_at, "未注明")}</dd>
              </div>
            </dl>
          </section>
        </>
      )}

      <section className="ag-social-pb__section" aria-label="历史版本与历次处置">
        <div className="ag-social-pb__section-header">
          <h2 className="ag-social-pb__section-title">历史版本与历次处置</h2>
          <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
            共 {data.version_count} 个连续版本
          </span>
        </div>

        <ol className="ag-social-pb__versions">
          {data.versions.map((ver) => {
            const isCurrent = ver.version === current.version;
            return (
              <li
                key={ver.version}
                className={`ag-social-pb__version-item${
                  isCurrent ? " ag-social-pb__version-item--current" : ""
                }`}
              >
                <a
                  className="ag-social-pb__version-link"
                  href={buildDetailHref(current.problem_id, ver.version)}
                  aria-current={isCurrent ? "page" : undefined}
                >
                  <div className="ag-social-pb__version-top">
                    <div className="ag-social-pb__version-head">
                      <span className="ag-social-pb__version-num">
                        第 {ver.version} 版{isCurrent ? "（当前查看）" : ""}
                      </span>
                      <span className="ag-social-pb__version-base">
                        {ver.base_version === 0
                          ? "初始版本"
                          : `基于第 ${ver.base_version} 版`}
                      </span>
                      <span
                        className={`ag-social-pb__badge ${getToneClass(ver.status_tone)}`}
                      >
                        {ver.status_label}
                      </span>
                      <span className="ag-social-pb__badge ag-social-pb__badge--secondary">
                        {ver.decision_label}
                      </span>
                    </div>
                    <span className="ag-social-pb__item-time">
                      {ver.saved_at ?? (ver.loaded ? "未注明时间" : "点击单独查看")}
                    </span>
                  </div>

                  {ver.loaded && ver.valid ? (
                    <p className="ag-social-pb__version-reason">
                      处置原因：{formatTextOrFallback(ver.reason, "未填写处置原因")}
                    </p>
                  ) : ver.loaded && !ver.valid ? (
                    <p className="ag-social-pb__version-reason">
                      {ver.integrity_error ?? "该版本一致性校验未通过"}
                    </p>
                  ) : (
                    <p className="ag-social-pb__version-reason">
                      受单批查询上限限制暂未展开，点击可单独查看该版本详情。
                    </p>
                  )}
                </a>
              </li>
            );
          })}
        </ol>
      </section>

      <footer className="ag-social-pb__footer-note">
        <span>只读回查视图 · 不展示原始证据路径与敏感信息</span>
        <span>
          本批查询 {data.queries_used} / {data.query_limit} 次
        </span>
      </footer>
    </article>
  );
}

export default function Problems({ url }: { url: URL }): ReactElement {
  const route = parseDiscoveryRoute(url);

  if (route.kind === "invalid") {
    return <InvalidLinkView reason={route.reason} />;
  }

  if (route.kind === "list") {
    return <ProblemListView />;
  }

  return <ProblemDetailView id={route.id} version={route.version} />;
}
