import { verifiedProblem } from './social-discovery.mjs'
import { ReaderLimit } from '../library.mjs'

const INTAKES_DIR = "runs/discovery/future_intake/intakes";
const MAX_QUERIES_PER_BATCH = 100;
const PROBLEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const VERSION_FILE_PATTERN = /^(\d{8})\.json$/;
const CJK_PATTERN = /[\u4e00-\u9fff]/;

const STATUS_META = {
  open: { label: "进行中", tone: "active" },
  active: { label: "进行中", tone: "active" },
  intake: { label: "已登记", tone: "active" },
  new: { label: "已登记", tone: "active" },
  registered: { label: "已登记", tone: "active" },
  triaged: { label: "已分诊", tone: "active" },
  reviewed: { label: "已复核", tone: "active" },
  investigating: { label: "核查中", tone: "active" },
  in_progress: { label: "核查中", tone: "active" },
  verifying: { label: "核验中", tone: "active" },
  watching: { label: "持续观察", tone: "waiting" },
  monitoring: { label: "持续观察", tone: "waiting" },
  observing: { label: "持续观察", tone: "waiting" },
  waiting: { label: "等待条件", tone: "waiting" },
  blocked: { label: "受阻待核", tone: "warning" },
  deferred: { label: "暂缓处理", tone: "waiting" },
  snoozed: { label: "暂缓处理", tone: "waiting" },
  paused: { label: "已暂停", tone: "waiting" },
  on_hold: { label: "暂缓处理", tone: "waiting" },
  frozen: { label: "已冻结", tone: "waiting" },
  escalated: { label: "已升级", tone: "warning" },
  promoted: { label: "已转入执行", tone: "positive" },
  converted: { label: "已转入执行", tone: "positive" },
  dispatched: { label: "已转入执行", tone: "positive" },
  resolved: { label: "已关闭", tone: "positive" },
  closed: { label: "已关闭", tone: "neutral" },
  completed: { label: "已完成", tone: "positive" },
  done: { label: "已完成", tone: "positive" },
  stopped: { label: "已终止", tone: "stopped" },
  terminated: { label: "已终止", tone: "stopped" },
  aborted: { label: "已终止", tone: "stopped" },
  cancelled: { label: "已取消", tone: "stopped" },
  canceled: { label: "已取消", tone: "stopped" },
  dropped: { label: "已搁置", tone: "stopped" },
  dismissed: { label: "已搁置", tone: "stopped" },
  rejected: { label: "已驳回", tone: "stopped" },
  archived: { label: "已归档", tone: "neutral" },
};

const DECISION_LABELS = {
  keep: "继续跟踪",
  retain: "继续跟踪",
  continue: "继续推进",
  watch: "保持观察",
  observe: "保持观察",
  monitor: "持续监控",
  wait: "等待条件",
  defer: "暂缓处理",
  snooze: "延后复核",
  hold: "暂缓保持",
  pause: "暂停推进",
  investigate: "深入核查",
  probe: "定向探查",
  explore: "继续探索",
  verify: "定向核验",
  promote: "升级推进",
  escalate: "升级处理",
  action: "转入行动",
  execute: "转入执行",
  commit: "确认立项",
  reframe: "重塑问题",
  narrow: "收敛范围",
  split: "拆分处理",
  update: "更新记录",
  revise: "修订定义",
  merge: "合并处理",
  freeze: "冻结观察",
  close: "结案关闭",
  resolve: "确认关闭",
  stop: "停止推进",
  terminate: "终止跟踪",
  drop: "搁置放弃",
  dismiss: "不再跟进",
  abandon: "放弃跟进",
  reject: "驳回关闭",
  archive: "归档留存",
};

const ORIGIN_MODE_LABELS = {
  proactive: "主动发现",
  active: "主动发现",
  autonomous: "自主巡检",
  reactive: "被动触发",
  passive: "被动触发",
  scheduled: "定期复核",
  periodic: "定期复核",
  review: "复盘触发",
  followup: "后续衍生",
  follow_up: "后续衍生",
  derived: "后续衍生",
  manual: "人工登记",
  user: "人工登记",
  human: "人工登记",
  intake: "收口登记",
  future_intake: "未来收口登记",
  signal: "信号触发",
  anomaly: "异常触发",
};

const GAP_KIND_LABELS = {
  evidence: "证据缺口",
  evidence_gap: "证据缺口",
  knowledge: "信息缺口",
  knowledge_gap: "信息缺口",
  info: "信息缺口",
  information: "信息缺口",
  verification: "核验缺口",
  verification_gap: "核验缺口",
  capability: "能力缺口",
  capability_gap: "能力缺口",
  timing: "时机缺口",
  temporal: "时机缺口",
  window: "时间窗口",
  dependency: "外部依赖",
  external_dependency: "外部依赖",
  definition: "定义边界",
  framing: "问题定义",
  scope: "范围边界",
  risk: "风险不确定性",
  uncertainty: "不确定性",
  contradiction: "结论冲突",
  conflict: "结论冲突",
  coverage: "覆盖盲区",
  blind_spot: "覆盖盲区",
};

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidProblemId(value) {
  return typeof value === "string" && PROBLEM_ID_PATTERN.test(value);
}

function parseRequestedVersion(value) {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 99999999
  ) {
    return { ok: true, value };
  }
  return { ok: false, value: null };
}

function formatVersionFile(version) {
  return `${String(version).padStart(8, "0")}.json`;
}

function sanitizeText(value) {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed
    .replace(
      /-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g,
      "[已脱敏密钥]",
    )
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, "Bearer [已脱敏凭证]")
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
      "[已脱敏凭证]",
    )
    .replace(/\bfile:\/\/[^\s"'<>)\],;，。；]+/gi, "[已脱敏路径]")
    .replace(
      /(^|[\s(["'`（【])\/(?:Users|home|private|var|tmp|etc|opt|srv|root|Volumes|mnt|proc|runs)\/[^\s"'<>)\],;，。；]+/g,
      "$1[已脱敏路径]",
    )
    .replace(/\b[A-Za-z]:\\[^\s"'<>)\],;，。；]+/g, "[已脱敏路径]")
    .replace(
      /\b(?:runs|evidence|artifacts|transcripts|logs)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8}\b/g,
      "[已脱敏路径]",
    );
}

function sanitizeStopConditions(value) {
  if (Array.isArray(value)) {
    const out = [];
    for (const item of value) {
      const cleaned = sanitizeText(item);
      if (cleaned) {
        out.push(cleaned);
      }
    }
    return out;
  }
  const single = sanitizeText(value);
  return single ? [single] : [];
}

function normalizeCodeKey(value) {
  return value.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

function translateStatus(rawValue) {
  const cleaned = sanitizeText(rawValue);
  if (!cleaned) {
    return { code: null, label: "未注明状态", tone: "neutral" };
  }
  const key = normalizeCodeKey(cleaned);
  const mapped = STATUS_META[key];
  if (mapped) {
    return { code: cleaned, label: mapped.label, tone: mapped.tone };
  }
  if (CJK_PATTERN.test(cleaned)) {
    return { code: cleaned, label: cleaned, tone: "neutral" };
  }
  return { code: cleaned, label: `其他状态（${cleaned}）`, tone: "neutral" };
}

function translateDictionary(rawValue, dictionary, emptyLabel, fallbackPrefix) {
  const cleaned = sanitizeText(rawValue);
  if (!cleaned) {
    return { code: null, label: emptyLabel };
  }
  const key = normalizeCodeKey(cleaned);
  if (dictionary[key]) {
    return { code: cleaned, label: dictionary[key] };
  }
  if (CJK_PATTERN.test(cleaned)) {
    return { code: cleaned, label: cleaned };
  }
  return { code: cleaned, label: `${fallbackPrefix}（${cleaned}）` };
}

function createBudgetedLibrary(library) {
  let used = 0;
  let exceeded = false;

  async function entries(relPath) {
    if (used >= MAX_QUERIES_PER_BATCH) {
      exceeded = true;
      return { ok: false, budgetExceeded: true, data: [] };
    }
    used += 1;
    try {
      const result = await library.entries(relPath);
      return {
        ok: true,
        budgetExceeded: false,
        data: Array.isArray(result) ? result : [],
      };
    } catch (error) {
      if (error instanceof ReaderLimit) throw error;
      return { ok: false, budgetExceeded: false, data: [] };
    }
  }

  async function json(relPath) {
    if (used >= MAX_QUERIES_PER_BATCH) {
      exceeded = true;
      return { ok: false, budgetExceeded: true, data: null };
    }
    used += 1;
    try {
      const result = await library.json(relPath);
      return { ok: true, budgetExceeded: false, data: result ?? null };
    } catch (error) {
      if (error instanceof ReaderLimit) throw error;
      return { ok: false, budgetExceeded: false, data: null };
    }
  }

  return {
    library,
    entries,
    json,
    get used() {
      return used;
    },
    get remaining() {
      return Math.max(0, MAX_QUERIES_PER_BATCH - used);
    },
    get exceeded() {
      return exceeded;
    },
  };
}

function inspectVersionEntries(dirents) {
  const versions = [];
  let hasMalformedJson = false;

  for (const entry of dirents) {
    if (!entry || typeof entry.name !== "string") {
      continue;
    }
    const isFile =
      typeof entry.isFile === "function" ? Boolean(entry.isFile()) : false;
    if (!isFile) {
      continue;
    }
    const match = VERSION_FILE_PATTERN.exec(entry.name);
    if (match) {
      versions.push(Number(match[1]));
    } else if (entry.name.toLowerCase().endsWith(".json")) {
      hasMalformedJson = true;
    }
  }

  if (versions.length === 0) {
    if (hasMalformedJson) {
      return {
        status: "invalid",
        versions: [],
        errorMessage: "版本文件命名不符合 8 位连续编号规范，已拒绝读取。",
      };
    }
    return { status: "empty", versions: [], errorMessage: null };
  }

  versions.sort((a, b) => a - b);

  if (hasMalformedJson || versions[0] !== 1) {
    return {
      status: "invalid",
      versions: [],
      errorMessage: "版本序号必须从 1 开始并采用 8 位连续编号，当前目录校验未通过。",
    };
  }

  for (let i = 0; i < versions.length; i += 1) {
    if (versions[i] !== i + 1) {
      return {
        status: "invalid",
        versions: [],
        errorMessage: "版本序号存在断层或重复，未通过连续性校验。",
      };
    }
  }

  return { status: "ok", versions, errorMessage: null };
}

function validateAndProjectVersion(raw, expectedId, expectedVersion, library) {
  // 有正式交接信息的版本不能降级为旧版摘要。旧版仅展示已投影的公开字段。
  const linked = isPlainObject(raw) && ('schema_version' in raw || raw.record?.handoff_id != null || raw.record?.evidence_verification != null)
  const checked = linked ? verifiedProblem(library, expectedId, expectedVersion) : null
  if (linked && !checked) return {
    problem_id:expectedId, version:expectedVersion, base_version:expectedVersion-1,
    saved_at:null, valid:false, integrity_error:'问题、交接记录或版本链不一致，已隐藏该版内容。', record:null,
  }

  if (!isPlainObject(raw)) {
    return {
      problem_id: expectedId,
      version: expectedVersion,
      base_version: expectedVersion - 1,
      saved_at: null,
      valid: false,
      integrity_error: "版本内容无法解析或为空，校验未通过。",
      record: null,
    };
  }

  if (
    typeof raw.version !== "number" ||
    !Number.isInteger(raw.version) ||
    raw.version !== expectedVersion
  ) {
    return {
      problem_id: expectedId,
      version: expectedVersion,
      base_version: expectedVersion - 1,
      saved_at: null,
      valid: false,
      integrity_error: "版本字段与版本编号不一致，校验未通过。",
      record: null,
    };
  }

  if (
    typeof raw.base_version !== "number" ||
    !Number.isInteger(raw.base_version) ||
    raw.base_version !== expectedVersion - 1
  ) {
    return {
      problem_id: expectedId,
      version: expectedVersion,
      base_version: expectedVersion - 1,
      saved_at: null,
      valid: false,
      integrity_error: "基线版本字段与上一版本序号不匹配，校验未通过。",
      record: null,
    };
  }

  if (
    raw.problem_id !== expectedId ||
    !isPlainObject(raw.record) ||
    raw.record.problem_id !== expectedId
  ) {
    return {
      problem_id: expectedId,
      version: expectedVersion,
      base_version: expectedVersion - 1,
      saved_at: null,
      valid: false,
      integrity_error: "记录中的问题标识与所属条目不一致，校验未通过。",
      record: null,
    };
  }

  const rec = raw.record;
  const statusInfo = translateStatus(rec.status);
  const decisionInfo = translateDictionary(
    rec.decision,
    DECISION_LABELS,
    "未记录处置",
    "其他处置",
  );
  const originInfo = translateDictionary(
    rec.origin_mode,
    ORIGIN_MODE_LABELS,
    "未注明来源",
    "其他来源",
  );
  const gapInfo = translateDictionary(
    rec.gap_kind,
    GAP_KIND_LABELS,
    "未分类缺口",
    "其他缺口",
  );

  return {
    problem_id: expectedId,
    version: expectedVersion,
    base_version: expectedVersion - 1,
    saved_at: sanitizeText(raw.saved_at),
    checked,
    valid: true,
    integrity_error: null,
    record: {
      problem_id: expectedId,
      original_question: sanitizeText(rec.original_question),
      current_question: sanitizeText(rec.current_question),
      frozen_as_of: sanitizeText(rec.frozen_as_of),
      origin_mode: originInfo.code,
      origin_mode_label: originInfo.label,
      gap_kind: gapInfo.code,
      gap_kind_label: gapInfo.label,
      decision: decisionInfo.code,
      decision_label: decisionInfo.label,
      status: statusInfo.code,
      status_label: statusInfo.label,
      status_tone: statusInfo.tone,
      reason: sanitizeText(rec.reason),
      next_review: sanitizeText(rec.next_review),
      waiting_condition: sanitizeText(rec.waiting_condition),
      stop_conditions: sanitizeStopConditions(rec.stop_conditions),
      next_step: sanitizeText(rec.next_step),
    },
  };
}

function toVersionSummary(detail) {
  if (!detail.valid || !detail.record) {
    return {
      version: detail.version,
      base_version: detail.base_version,
      saved_at: detail.saved_at,
      loaded: true,
      valid: false,
      integrity_error: detail.integrity_error,
      decision: null,
      decision_label: "校验未通过",
      status: null,
      status_label: "校验异常",
      status_tone: "warning",
      reason: null,
      current_question: null,
    };
  }
  return {
    version: detail.version,
    base_version: detail.base_version,
    saved_at: detail.saved_at,
    loaded: true,
    valid: true,
    integrity_error: null,
    decision: detail.record.decision,
    decision_label: detail.record.decision_label,
    status: detail.record.status,
    status_label: detail.record.status_label,
    status_tone: detail.record.status_tone,
    reason: detail.record.reason,
    current_question: detail.record.current_question,
  };
}

function compareListItems(a, b) {
  const timeA = a.saved_at ?? "";
  const timeB = b.saved_at ?? "";
  if (timeA !== timeB) {
    return timeB.localeCompare(timeA);
  }
  return a.problem_id.localeCompare(b.problem_id);
}

async function handleList(lib) {
  const rootRes = await lib.entries(INTAKES_DIR);
  if (rootRes.budgetExceeded) {
    return {
      mode: "list",
      ok: false,
      error_code: "QUERY_LIMIT_EXCEEDED",
      error_message: `单批查询已达上限（${MAX_QUERIES_PER_BATCH} 次），无法加载问题列表。`,
      items: [],
      total_count: 0,
      loaded_count: 0,
      skipped_invalid_entries: 0,
      truncated: true,
      query_limit: MAX_QUERIES_PER_BATCH,
      queries_used: lib.used,
      notice: `已达单批 ${MAX_QUERIES_PER_BATCH} 次查询上限。`,
    };
  }

  const validIds = [];
  let skippedInvalidEntries = 0;

  for (const entry of rootRes.data) {
    if (!entry || typeof entry.name !== "string") {
      continue;
    }
    const isDir =
      typeof entry.isDirectory === "function" ? Boolean(entry.isDirectory()) : false;
    if (!isDir) {
      continue;
    }
    if (isValidProblemId(entry.name)) {
      validIds.push(entry.name);
    } else {
      skippedInvalidEntries += 1;
    }
  }

  validIds.sort((a, b) => a.localeCompare(b));

  const items = [];
  let truncated = false;

  for (const problemId of validIds) {
    if (lib.remaining < 2) {
      truncated = true;
      break;
    }

    const versionsDir = `${INTAKES_DIR}/${problemId}/versions`;
    const versionsRes = await lib.entries(versionsDir);
    if (versionsRes.budgetExceeded) {
      truncated = true;
      break;
    }

    const inspected = inspectVersionEntries(versionsRes.data);
    if (inspected.status === "empty") {
      items.push({
        problem_id: problemId,
        latest_version: null,
        version_count: 0,
        saved_at: null,
        valid: false,
        integrity_error: "该条目尚未包含有效版本文件。",
        current_question: null,
        original_question: null,
        decision: null,
        decision_label: "无版本记录",
        status: null,
        status_label: "暂无版本",
        status_tone: "neutral",
        reason: null,
        next_review: null,
        frozen_as_of: null,
      });
      continue;
    }

    if (inspected.status === "invalid") {
      items.push({
        problem_id: problemId,
        latest_version: null,
        version_count: 0,
        saved_at: null,
        valid: false,
        integrity_error: inspected.errorMessage,
        current_question: null,
        original_question: null,
        decision: null,
        decision_label: "校验未通过",
        status: null,
        status_label: "校验异常",
        status_tone: "warning",
        reason: null,
        next_review: null,
        frozen_as_of: null,
      });
      continue;
    }

    const latestVersion = inspected.versions[inspected.versions.length - 1];
    const latestFilePath = `${versionsDir}/${formatVersionFile(latestVersion)}`;
    const jsonRes = await lib.json(latestFilePath);
    if (jsonRes.budgetExceeded) {
      truncated = true;
      break;
    }

    const projected = validateAndProjectVersion(
      jsonRes.data,
      problemId,
      latestVersion,
      lib.library,
    );

    if (!projected.valid || !projected.record) {
      items.push({
        problem_id: problemId,
        latest_version: latestVersion,
        version_count: inspected.versions.length,
        saved_at: projected.saved_at,
        valid: false,
        integrity_error: projected.integrity_error,
        current_question: null,
        original_question: null,
        decision: null,
        decision_label: "校验未通过",
        status: null,
        status_label: "校验异常",
        status_tone: "warning",
        reason: null,
        next_review: null,
        frozen_as_of: null,
      });
      continue;
    }

    items.push({
      problem_id: problemId,
      latest_version: latestVersion,
      version_count: inspected.versions.length,
      saved_at: projected.saved_at,
      valid: true,
      integrity_error: null,
      current_question: projected.record.current_question,
      original_question: projected.record.original_question,
      decision: projected.record.decision,
      decision_label: projected.checked?.decisionZh || projected.record.decision_label,
      status: projected.record.status,
      status_label: projected.checked?.statusZh || projected.record.status_label,
      status_tone: projected.record.status_tone,
      reason: projected.record.reason,
      next_review: projected.record.next_review,
      frozen_as_of: projected.record.frozen_as_of,
    });
  }

  items.sort(compareListItems);

  const noticeParts = [];
  if (truncated) {
    noticeParts.push(
      `单批查询已达上限（${MAX_QUERIES_PER_BATCH} 次），当前仅加载 ${items.length} / ${validIds.length} 条问题记录，其余条目未继续读取。`,
    );
  }
  if (skippedInvalidEntries > 0) {
    noticeParts.push(
      `已自动跳过 ${skippedInvalidEntries} 个不符合标识规范的目录条目。`,
    );
  }

  return {
    mode: "list",
    ok: true,
    error_code: null,
    error_message: null,
    items,
    total_count: validIds.length,
    loaded_count: items.length,
    skipped_invalid_entries: skippedInvalidEntries,
    truncated,
    query_limit: MAX_QUERIES_PER_BATCH,
    queries_used: lib.used,
    notice: noticeParts.length > 0 ? noticeParts.join(" ") : null,
  };
}

async function handleDetail(lib, problemId, requestedVersion) {
  const versionsDir = `${INTAKES_DIR}/${problemId}/versions`;
  const versionsRes = await lib.entries(versionsDir);

  if (versionsRes.budgetExceeded) {
    return {
      mode: "detail",
      ok: false,
      error_code: "QUERY_LIMIT_EXCEEDED",
      error_message: `单批查询已达上限（${MAX_QUERIES_PER_BATCH} 次），无法读取问题版本目录。`,
      problem_id: problemId,
      requested_version: requestedVersion,
      latest_version: null,
      version_count: 0,
      current: null,
      previous_summary: null,
      versions: [],
      truncated: true,
      query_limit: MAX_QUERIES_PER_BATCH,
      queries_used: lib.used,
      notice: null,
    };
  }

  const inspected = inspectVersionEntries(versionsRes.data);
  if (inspected.status === "empty") {
    return {
      mode: "detail",
      ok: false,
      error_code: "NOT_FOUND",
      error_message: "未找到该问题的已登记版本记录。",
      problem_id: problemId,
      requested_version: requestedVersion,
      latest_version: null,
      version_count: 0,
      current: null,
      previous_summary: null,
      versions: [],
      truncated: false,
      query_limit: MAX_QUERIES_PER_BATCH,
      queries_used: lib.used,
      notice: null,
    };
  }

  if (inspected.status === "invalid") {
    return {
      mode: "detail",
      ok: false,
      error_code: "INVALID_VERSION_SEQUENCE",
      error_message: inspected.errorMessage,
      problem_id: problemId,
      requested_version: requestedVersion,
      latest_version: null,
      version_count: 0,
      current: null,
      previous_summary: null,
      versions: [],
      truncated: false,
      query_limit: MAX_QUERIES_PER_BATCH,
      queries_used: lib.used,
      notice: null,
    };
  }

  const latestVersion = inspected.versions[inspected.versions.length - 1];
  const targetVersion =
    requestedVersion === null ? latestVersion : requestedVersion;

  if (targetVersion < 1 || targetVersion > latestVersion) {
    return {
      mode: "detail",
      ok: false,
      error_code: "VERSION_NOT_FOUND",
      error_message: `所请求的第 ${targetVersion} 版不存在（当前共有 ${latestVersion} 个连续版本）。`,
      problem_id: problemId,
      requested_version: targetVersion,
      latest_version: latestVersion,
      version_count: inspected.versions.length,
      current: null,
      previous_summary: null,
      versions: [],
      truncated: false,
      query_limit: MAX_QUERIES_PER_BATCH,
      queries_used: lib.used,
      notice: null,
    };
  }

  const loadedDetails = new Map();
  let truncated = false;

  async function loadSingleVersion(ver) {
    if (loadedDetails.has(ver)) {
      return loadedDetails.get(ver);
    }
    if (lib.remaining < 1) {
      truncated = true;
      return null;
    }
    const filePath = `${versionsDir}/${formatVersionFile(ver)}`;
    const jsonRes = await lib.json(filePath);
    if (jsonRes.budgetExceeded) {
      truncated = true;
      return null;
    }
    const projected = validateAndProjectVersion(jsonRes.data, problemId, ver, lib.library);
    loadedDetails.set(ver, projected);
    return projected;
  }

  const current = await loadSingleVersion(targetVersion);

  // 正式版本已经核对整条历史，不重复逐版重新读取全部原件。
  if (current?.checked) return {
    mode:'detail', ok:true, problem_id:problemId, requested_version:targetVersion, latest_version:latestVersion,
    version_count:latestVersion, current, previous_summary:null, versions:[], truncated:false,
    query_limit:MAX_QUERIES_PER_BATCH, queries_used:lib.used, notice:null,
  };
  let previousSummary = null;
  if (targetVersion > 1) {
    const prevDetail = await loadSingleVersion(targetVersion - 1);
    if (prevDetail) {
      previousSummary = toVersionSummary(prevDetail);
    }
  }

  for (let v = latestVersion; v >= 1; v -= 1) {
    if (loadedDetails.has(v)) {
      continue;
    }
    if (lib.remaining < 1) {
      truncated = true;
      break;
    }
    await loadSingleVersion(v);
  }

  const versions = [];
  for (let v = latestVersion; v >= 1; v -= 1) {
    const detail = loadedDetails.get(v);
    if (detail) {
      versions.push(toVersionSummary(detail));
    } else {
      versions.push({
        version: v,
        base_version: v - 1,
        saved_at: null,
        loaded: false,
        valid: false,
        integrity_error: null,
        decision: null,
        decision_label: "未在当前批次加载",
        status: null,
        status_label: "待单独查看",
        status_tone: "neutral",
        reason: null,
        current_question: null,
      });
    }
  }

  const notice = truncated
    ? `单批查询已达上限（${MAX_QUERIES_PER_BATCH} 次），已加载当前版本与最近的 ${loadedDetails.size} 个历史版本；其余较早版本可点击版本号单独查看。`
    : null;

  return {
    mode: "detail",
    ok: true,
    error_code: null,
    error_message: null,
    problem_id: problemId,
    requested_version: targetVersion,
    latest_version: latestVersion,
    version_count: inspected.versions.length,
    current,
    previous_summary: previousSummary,
    versions,
    truncated,
    query_limit: MAX_QUERIES_PER_BATCH,
    queries_used: lib.used,
    notice,
  };
}

export function problemsQueries(library) {
  return {
    "columnSocial.problems": async (rawId = null, rawVersion = null) => {
      if (
        !library ||
        typeof library.entries !== "function" ||
        typeof library.json !== "function"
      ) {
        return {
          mode: rawId === null || rawId === undefined ? "list" : "detail",
          ok: false,
          error_code: "UNAVAILABLE",
          error_message: "只读数据接口不可用，无法查询问题历史。",
          items: [],
          total_count: 0,
          loaded_count: 0,
          skipped_invalid_entries: 0,
          problem_id: null,
          requested_version: null,
          latest_version: null,
          version_count: 0,
          current: null,
          previous_summary: null,
          versions: [],
          truncated: false,
          query_limit: MAX_QUERIES_PER_BATCH,
          queries_used: 0,
          notice: null,
        };
      }

      const lib = createBudgetedLibrary(library);

      if (rawId === null || rawId === undefined) {
        if (rawVersion !== null && rawVersion !== undefined) {
          return {
            mode: "list",
            ok: false,
            error_code: "INVALID_QUERY",
            error_message: "列表查询不允许指定版本号，已拒绝该请求。",
            items: [],
            total_count: 0,
            loaded_count: 0,
            skipped_invalid_entries: 0,
            truncated: false,
            query_limit: MAX_QUERIES_PER_BATCH,
            queries_used: 0,
            notice: null,
          };
        }
        return handleList(lib);
      }

      if (!isValidProblemId(rawId)) {
        return {
          mode: "detail",
          ok: false,
          error_code: "INVALID_ID",
          error_message:
            "问题标识仅允许字母、数字、下划线和连字符，已拒绝非法或遍历路径请求。",
          problem_id: null,
          requested_version: null,
          latest_version: null,
          version_count: 0,
          current: null,
          previous_summary: null,
          versions: [],
          truncated: false,
          query_limit: MAX_QUERIES_PER_BATCH,
          queries_used: 0,
          notice: null,
        };
      }

      const parsedVersion = parseRequestedVersion(rawVersion);
      if (!parsedVersion.ok) {
        return {
          mode: "detail",
          ok: false,
          error_code: "INVALID_VERSION",
          error_message: "版本号必须为从 1 开始的正整数，已拒绝该请求。",
          problem_id: rawId,
          requested_version: null,
          latest_version: null,
          version_count: 0,
          current: null,
          previous_summary: null,
          versions: [],
          truncated: false,
          query_limit: MAX_QUERIES_PER_BATCH,
          queries_used: 0,
          notice: null,
        };
      }

      return handleDetail(lib, rawId, parsedVersion.value);
    },
  };
}
