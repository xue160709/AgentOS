import { getLocalToday } from './social-novelty.mjs'
import { dossier, signature } from './social-dossier.mjs'
import { ReaderLimit } from '../library.mjs'
import { sanitizeExternalUrl } from "../matches.mjs";
import { createHash } from "node:crypto";

const CURRENT_JSON_PATH = "runs/pipeline/attention/current.json";
const WEEKLY_DIR_PATH = "runs/pipeline/attention/weekly";
const RSS_JSON_PATH = "keywords/rss_sources.json";
const WIKI_ENTITIES_DIR = "wiki/entities";

const WEEKLY_FILE_PATTERN = /^(\d{4}-W\d{2})\.json$/;
const ENTITY_ID_PATTERN = /^(?:[a-f0-9]{64}|entity-[a-f0-9]{24})$/;

const VALID_TABS = new Set(["focus", "weekly", "entities", "rss", "keywords"]);
const VALID_BUCKETS = new Set([
  "selected",
  "standby",
  "history",
  "paused",
  "retired",
  "expanded",
]);
const VALID_SORTS = new Set([
  "default",
  "score_desc",
  "score_asc",
  "gap_desc",
  "pending_desc",
  "leads_desc",
  "cited_desc",
  "ingested_desc",
  "errors_desc",
]);

const ENTITY_CATEGORIES = [
  { key: "persons", label: "人物" },
  { key: "organizations", label: "组织" },
  { key: "products", label: "产品" },
  { key: "companies", label: "公司" },
  { key: "models", label: "模型" },
  { key: "repos", label: "代码仓库" },
];

const ENTITY_CATEGORY_MAP = new Map(
  ENTITY_CATEGORIES.map((item) => [item.key, item.label]),
);

const KEYWORD_WHITELIST = [
  { key: "web_search_seed", label: "网页搜索 · 种子词" },
  { key: "web_search_dynamic", label: "网页搜索 · 动态词" },
  { key: "web_search_innovation", label: "网页搜索 · 创新词" },
  { key: "web_search_deepdive", label: "网页搜索 · 深挖" },
  { key: "hackernews_painpoints", label: "Hacker News 痛点" },
  { key: "twitter_deepdive_painpoints", label: "X / Twitter 深挖" },
  { key: "reddit_deepdive_painpoints", label: "Reddit 深挖" },
  { key: "web_search_archive", label: "网页搜索 · 归档词" },
  { key: "arxiv_queries", label: "arXiv 学术检索" },
  { key: "hackernews_tech", label: "Hacker News 技术" },
  { key: "twitter_tech", label: "X / Twitter 技术" },
  { key: "twitter_painpoints", label: "X / Twitter 痛点" },
  { key: "reddit_tech", label: "Reddit 技术" },
  { key: "reddit_painpoints", label: "Reddit 痛点" },
  { key: "xiaohongshu_painpoints", label: "小红书痛点" },
];

const KEYWORD_ARRAY_FIELDS = [
  { key: "queries", label: "检索词" },
  { key: "search_queries", label: "搜索词" },
  { key: "pain_queries", label: "痛点词" },
  { key: "tech_queries", label: "技术词" },
  { key: "sections", label: "栏目" },
  { key: "subreddits", label: "子版块" },
];

const KEYWORD_FIELD_LABELS = new Map([
  ...KEYWORD_ARRAY_FIELDS.map((item) => [item.key, item.label]),
  ["sources.queries", "来源检索词"],
]);

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function toCleanString(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

function toNullableNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (Array.isArray(value)) return value.length;
  return null;
}

function toSafeCount(value) {
  const num = toNullableNumber(value);
  return num === null ? 0 : num;
}

function isSafePathSegment(name) {
  if (typeof name !== "string" || name.length === 0) return false;
  if (name === "." || name === ".." || name.startsWith(".")) return false;
  if (
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\0") ||
    name.includes("..")
  ) {
    return false;
  }
  return true;
}

function isDirentDirectory(entry) {
  if (!entry || typeof entry.name !== "string") return false;
  if (typeof entry.isDirectory === "function") {
    return Boolean(entry.isDirectory());
  }
  return Boolean(entry.isDirectory);
}

function isDirentFile(entry) {
  if (!entry || typeof entry.name !== "string") return false;
  if (typeof entry.isFile === "function") {
    return Boolean(entry.isFile());
  }
  if (typeof entry.isFile === "boolean") {
    return entry.isFile;
  }
  return !isDirentDirectory(entry);
}

async function readJsonSafe(library, relPath) {
  if (!library || typeof library.json !== "function") return null;
  try {
    const data = await library.json(relPath);
    return data ?? null;
  } catch (error) {
    if (error instanceof ReaderLimit) throw error;
    return null;
  }
}

async function readEntriesSafe(library, relDir) {
  if (!library || typeof library.entries !== "function") return [];
  try {
    const entries = await library.entries(relDir);
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

async function readTextSafe(library, relPath) {
  if (!library || typeof library.bytes !== "function") return null;
  try {
    const raw = await library.bytes(relPath);
    if (raw == null) return null;
    if (Buffer.isBuffer(raw)) return raw.toString("utf8");
    if (raw instanceof Uint8Array) {
      return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString(
        "utf8",
      );
    }
    if (typeof raw === "string") return raw;
    return null;
  } catch (error) {
    if (error instanceof ReaderLimit) throw error;
    return null;
  }
}

function createEntityId(category, name) {
  return createHash("sha256")
    .update(`${category}/${name}`, "utf8")
    .digest("hex");
}

function parsePagination(params) {
  const rawPage = Number.parseInt(toCleanString(params.page), 10);
  const rawPageSize = Number.parseInt(toCleanString(params.pageSize), 10);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(rawPageSize, MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  return { page, pageSize };
}

function paginateItems(items, requestedPage, pageSize) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const start = (page - 1) * pageSize;
  return {
    items: items.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
    },
  };
}

function uniqueSorted(values) {
  return Array.from(
    new Set(values.map((v) => toCleanString(v)).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function normalizeStatsMap(rawStats) {
  const map = new Map();
  if (!isPlainObject(rawStats)) return map;
  for (const [sourceId, value] of Object.entries(rawStats)) {
    if (!isPlainObject(value)) continue;
    map.set(sourceId, {
      source_id: sourceId,
      days: toSafeCount(value.days),
      errors: toSafeCount(value.errors),
      ingested: toSafeCount(value.ingested),
      cited: toSafeCount(value.cited),
      newCount: toSafeCount(value.new),
    });
  }
  return map;
}

function summarizeStats(statsMap) {
  let ingested = 0;
  let cited = 0;
  let newCount = 0;
  let errors = 0;
  for (const item of statsMap.values()) {
    ingested += item.ingested;
    cited += item.cited;
    newCount += item.newCount;
    errors += item.errors;
  }
  return {
    sources: statsMap.size,
    ingested,
    cited,
    newCount,
    errors,
  };
}

function normalizeAttentionRow(raw, statsMap, fallbackSourceId = "", bucket) {
  if (typeof raw === "string") {
    const id = raw.trim();
    const matchedStats = statsMap.get(id) ?? null;
    return {
      ref: id,
      version: "",
      condition: "",
      side: "",
      future: "",
      score: null,
      gap: null,
      pending: null,
      leads: null,
      kind: "",
      origin: "",
      query: "",
      source_id: id,
      why: "",
      ...(bucket ? { bucket } : {}),
      stats: matchedStats,
    };
  }
  if (!isPlainObject(raw)) {
    const id = toCleanString(fallbackSourceId);
    return {
      ref: id,
      version: "",
      condition: "",
      side: "",
      future: "",
      score: null,
      gap: null,
      pending: null,
      leads: null,
      kind: "",
      origin: "",
      query: "",
      source_id: id,
      why: "",
      ...(bucket ? { bucket } : {}),
      stats: id ? (statsMap.get(id) ?? null) : null,
    };
  }

  const sourceId = toCleanString(raw.source_id || fallbackSourceId);
  const ref = toCleanString(raw.ref || fallbackSourceId || sourceId);
  const why = toCleanString(raw.why ?? raw.reason ?? "");
  const matchedStats = sourceId ? (statsMap.get(sourceId) ?? null) : null;

  return {
    ref,
    version: toCleanString(raw.version),
    condition: toCleanString(raw.condition),
    side: toCleanString(raw.side),
    future: toCleanString(raw.future),
    score: toNullableNumber(raw.score),
    gap: typeof raw.gap === "boolean" ? Number(raw.gap) : toNullableNumber(raw.gap),
    pending: toNullableNumber(raw.pending),
    leads: toNullableNumber(raw.leads),
    kind: toCleanString(raw.kind),
    origin: toCleanString(raw.origin),
    query: toCleanString(raw.query),
    source_id: sourceId,
    why,
    ...(bucket ? { bucket } : {}),
    stats: matchedStats,
  };
}

function normalizeCurrentData(rawCurrent) {
  if (!isPlainObject(rawCurrent)) {
    return {
      available: false,
      date: "",
      expires: "",
      week: "",
      expanded: "",
      statsMap: new Map(),
      statsSummary: {
        sources: 0,
        ingested: 0,
        cited: 0,
        newCount: 0,
        errors: 0,
      },
      buckets: {
        selected: [],
        standby: [],
        history: [],
        paused: [],
        retired: [],
        expanded: [],
      },
    };
  }

  const statsMap = normalizeStatsMap(rawCurrent.stats);
  const selected = Array.isArray(rawCurrent.selected)
    ? rawCurrent.selected.map((item) =>
        normalizeAttentionRow(item, statsMap, "", "selected"),
      )
    : [];

  const history = [];
  if (isPlainObject(rawCurrent.history)) {
    for (const [sourceId, entry] of Object.entries(rawCurrent.history)) {
      if (Array.isArray(entry)) {
        for (const item of entry) {
          history.push(normalizeAttentionRow(item, statsMap, sourceId, "history"));
        }
      } else {
        history.push(normalizeAttentionRow(entry, statsMap, sourceId, "history"));
      }
    }
  } else if (Array.isArray(rawCurrent.history)) {
    for (const item of rawCurrent.history) {
      history.push(normalizeAttentionRow(item, statsMap, "", "history"));
    }
  }

  const paused = Array.isArray(rawCurrent.paused)
    ? rawCurrent.paused.map((item) =>
        normalizeAttentionRow(item, statsMap, "", "paused"),
      )
    : [];

  const retired = [];
  if (isPlainObject(rawCurrent.retired)) {
    for (const [key, entry] of Object.entries(rawCurrent.retired)) {
      if (typeof entry === "string") {
        retired.push({
          ...normalizeAttentionRow({}, statsMap, key, "retired"),
          why: entry.trim(),
        });
      } else if (Array.isArray(entry)) {
        for (const item of entry) {
          retired.push(normalizeAttentionRow(item, statsMap, key, "retired"));
        }
      } else {
        retired.push(normalizeAttentionRow(entry, statsMap, key, "retired"));
      }
    }
  } else if (Array.isArray(rawCurrent.retired)) {
    for (const item of rawCurrent.retired) {
      retired.push(normalizeAttentionRow(item, statsMap, "", "retired"));
    }
  }

  let expandedLabel = "";
  const expandedRows = [];
  if (Array.isArray(rawCurrent.expanded)) {
    expandedLabel = `${rawCurrent.expanded.length} 项`;
    for (const item of rawCurrent.expanded) {
      expandedRows.push(normalizeAttentionRow(item, statsMap, "", "expanded"));
    }
  } else if (typeof rawCurrent.expanded === "boolean") {
    expandedLabel = rawCurrent.expanded ? "已扩展" : "未扩展";
  } else if (typeof rawCurrent.expanded === "number") {
    expandedLabel = String(rawCurrent.expanded);
  } else if (typeof rawCurrent.expanded === "string") {
    expandedLabel = rawCurrent.expanded.trim();
  }

  return {
    available: true,
    date: toCleanString(rawCurrent.date),
    expires: toCleanString(rawCurrent.expires),
    week: toCleanString(rawCurrent.week),
    expanded: expandedLabel,
    statsMap,
    statsSummary: summarizeStats(statsMap),
    buckets: {
      selected,
      standby: Array.isArray(rawCurrent.standby) ? rawCurrent.standby.map(row=>normalizeAttentionRow(row,statsMap,"","standby")) : [],
      history,
      paused,
      retired,
      expanded: expandedRows,
    },
  };
}

function filterAndSortAttentionRows(rows, filters) {
  const qLower = filters.q.toLowerCase();
  const filtered = rows.filter((row) => {
    if (filters.kind && row.kind !== filters.kind) return false;
    if (filters.side && row.side !== filters.side) return false;
    if (filters.origin && row.origin !== filters.origin) return false;
    if (qLower) {
      const haystack = [
        row.ref,
        row.version,
        row.condition,
        row.side,
        row.future,
        row.kind,
        row.origin,
        row.query,
        row.source_id,
        row.why,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(qLower)) return false;
    }
    return true;
  });

  if (filters.sort === "default") return filtered;

  const sorted = [...filtered];
  const metricValue = (row, key) => {
    switch (key) {
      case "score":
        return row.score ?? -Infinity;
      case "gap":
        return row.gap ?? -Infinity;
      case "pending":
        return row.pending ?? -Infinity;
      case "leads":
        return row.leads ?? -Infinity;
      case "cited":
        return row.stats ? row.stats.cited : -Infinity;
      case "ingested":
        return row.stats ? row.stats.ingested : -Infinity;
      case "errors":
        return row.stats ? row.stats.errors : -Infinity;
      default:
        return 0;
    }
  };

  sorted.sort((a, b) => {
    switch (filters.sort) {
      case "score_desc":
        return metricValue(b, "score") - metricValue(a, "score");
      case "score_asc":
        return (a.score ?? Infinity) - (b.score ?? Infinity);
      case "gap_desc":
        return metricValue(b, "gap") - metricValue(a, "gap");
      case "pending_desc":
        return metricValue(b, "pending") - metricValue(a, "pending");
      case "leads_desc":
        return metricValue(b, "leads") - metricValue(a, "leads");
      case "cited_desc":
        return metricValue(b, "cited") - metricValue(a, "cited");
      case "ingested_desc":
        return metricValue(b, "ingested") - metricValue(a, "ingested");
      case "errors_desc":
        return metricValue(b, "errors") - metricValue(a, "errors");
      default:
        return 0;
    }
  });
  return sorted;
}

async function listAvailableWeeks(library) {
  const entries = await readEntriesSafe(library, WEEKLY_DIR_PATH);
  const weeks = [];
  for (const entry of entries) {
    if (!isDirentFile(entry)) continue;
    const match = WEEKLY_FILE_PATTERN.exec(entry.name);
    if (match && match[1]) {
      weeks.push(match[1]);
    }
  }
  return weeks.sort((a, b) => b.localeCompare(a));
}

async function loadWeeklyRows(library, week, statsMap) {
  if (!week || !/^\d{4}-W\d{2}$/.test(week)) return null;
  const raw = await readJsonSafe(library, `${WEEKLY_DIR_PATH}/${week}.json`);
  if (raw == null) return null;
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (isPlainObject(raw)) {
    if (Array.isArray(raw.items)) list = raw.items;
    else if (Array.isArray(raw.selected)) list = raw.selected;
    else if (Array.isArray(raw.rows)) list = raw.rows;
  }
  return list.map((item) => normalizeAttentionRow(item, statsMap));
}

function parseMarkdownDocument(rawText, fallbackName) {
  if (typeof rawText !== "string") {
    return {
      title: fallbackName,
      summary: "",
      meta: [],
      body: null,
    };
  }

  let content = rawText.replace(/\r\n/g, "\n");
  const meta = [];

  if (content.startsWith("---\n")) {
    const endIdx = content.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const fmBlock = content.slice(4, endIdx);
      const afterEnd = content.indexOf("\n", endIdx + 4);
      content = afterEnd === -1 ? "" : content.slice(afterEnd + 1);
      for (const line of fmBlock.split("\n")) {
        const colonIdx = line.indexOf(":");
        if (colonIdx <= 0) continue;
        const key = line.slice(0, colonIdx).trim();
        const rawVal = line.slice(colonIdx + 1).trim();
        const value = rawVal.replace(/^['"]|['"]$/g, "");
        if (key && value && /^(?:title|name|description|summary|aliases|tags|status|type)$/i.test(key)) {
          meta.push({ key, value });
        }
      }
    }
  }

  const metaMap = new Map(meta.map((item) => [item.key.toLowerCase(), item.value]));

  let title = metaMap.get("title") || metaMap.get("name") || "";
  let summary = metaMap.get("summary") || metaMap.get("description") || "";

  const lines = content.split("\n");
  const paragraphLines = [];
  let inCodeBlock = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (!title && trimmed.startsWith("# ")) {
      title = trimmed.slice(2).trim();
      continue;
    }

    if (!summary) {
      if (!trimmed) {
        if (paragraphLines.length > 0) break;
        continue;
      }
      if (
        trimmed.startsWith("#") ||
        trimmed.startsWith("---") ||
        trimmed.startsWith("***") ||
        trimmed.startsWith("|")
      ) {
        if (paragraphLines.length > 0) break;
        continue;
      }
      const cleaned = trimmed
        .replace(/^[-*+>\d.)\s]+/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`~]/g, "")
        .trim();
      if (cleaned) {
        paragraphLines.push(cleaned);
      }
    }
  }

  if (!summary && paragraphLines.length > 0) {
    summary = paragraphLines.join(" ");
  }
  if (summary.length > 180) {
    summary = `${summary.slice(0, 177)}...`;
  }

  return {
    title: title || fallbackName,
    summary,
    meta,
    body: content.trim(),
  };
}

async function scanEntityDirectoryIndex(library) {
  const countsByCategory = {
    persons: 0,
    organizations: 0,
    products: 0,
    companies: 0,
    models: 0,
    repos: 0,
  };

  const results = await Promise.all(
    ENTITY_CATEGORIES.map(async ({ key, label }) => {
      const entries = await readEntriesSafe(library, `${WIKI_ENTITIES_DIR}/${key}`);
      const items = [];
      for (const entry of entries) {
        if (!isDirentDirectory(entry)) continue;
        if (!isSafePathSegment(entry.name)) continue;
        items.push({
          id: createEntityId(key, entry.name),
          decisionId: 'entity-'+signature(key+'/'+entry.name),
          category: key,
          categoryLabel: label,
          name: entry.name,
        });
      }
      items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
      return { key, items };
    }),
  );

  const all = [];
  for (const { key, items } of results) {
    countsByCategory[key] = items.length;
    for (const item of items) {
      all.push(item);
    }
  }

  return {
    all,
    countsByCategory,
    totalAll: all.length,
  };
}

async function hydrateEntitySummary(library, ref, includeSources=true) {
  const baseDir = `${WIKI_ENTITIES_DIR}/${ref.category}/${ref.name}`;
  const [childEntries, indexText] = await Promise.all([
    readEntriesSafe(library, baseDir),
    readTextSafe(library, `${baseDir}/index.md`),
  ]);

  const fileNames = new Set(
    childEntries.filter(isDirentFile).map((entry) => entry.name),
  );
  const parsed = parseMarkdownDocument(indexText, ref.name);

  return {
    id: ref.id,
    decisionId: ref.decisionId,
    category: ref.category,
    categoryLabel: ref.categoryLabel,
    name: ref.name,
    title: parsed.title,
    summary: parsed.summary,
    hasIndex: indexText !== null || fileNames.has("index.md"),
    hasSources: fileNames.has("sources.md"),
    ...(includeSources ? dossier(library,ref,{},true) : null),
    hasTimeline: fileNames.has("timeline.md"),
    searchMeta: parsed.meta.map((m) => `${m.key} ${m.value}`).join(" "),
  };
}

async function loadRssSources(library, statsMap) {
  const raw = await readJsonSafe(library, RSS_JSON_PATH);
  if (!isPlainObject(raw) || !Array.isArray(raw.sources)) {
    return { available: false, items: [] };
  }
  const items = raw.sources
    .filter((item) => isPlainObject(item))
    .map((item) => {
      const id = toCleanString(item.id);
      return {
        id,
        url: sanitizeExternalUrl(item.url) ?? "",
        category: toCleanString(item.category),
        status: toCleanString(item.status),
        stats: id ? (statsMap.get(id) ?? null) : null,
      };
    });
  stampSources(items)
  return { available: true, items };
}

function extractKeywordElement(el, defaults) {
  if (typeof el === "string") {
    const query = el.trim();
    if (!query) return null;
    return {
      ...defaults,
      query,
      category: defaults.category,
      status: defaults.status,
    };
  }
  if (!isPlainObject(el)) return null;
  const query = toCleanString(
    el.query ?? el.q ?? el.term ?? el.subreddit ?? el.name ?? el.keyword ?? el.category ?? "",
  );
  const category = toCleanString(el.category ?? el.topic ?? el.tag ?? defaults.category);
  const status = toCleanString(el.status ?? defaults.status);
  if (!query && !category) return null;
  return {
    ...defaults,
    query,
    expires: toCleanString(el.expires),
    pending: /^q-\d{8}-\d{1,6}$/.test(el.pending_id) ? el.pending_id : "",
    category,
    status,
  };
}

async function loadAllKeywords(library) {
  const loadedFiles = await Promise.all(
    KEYWORD_WHITELIST.map(async ({ key, label }) => {
      const raw = await readJsonSafe(library, `keywords/${key}.json`);
      if (!isPlainObject(raw)) {
        return {
          summary: {
            key,
            label,
            status: "",
            count: 0,
            available: false,
          },
          entries: [],
        };
      }

      const fileStatus = toCleanString(raw.status);
      const entries = [];

      for (const { key: fieldKey, label: fieldLabel } of KEYWORD_ARRAY_FIELDS) {
        const arr = raw[fieldKey];
        if (!Array.isArray(arr)) continue;
        for (const el of arr) {
          const item = extractKeywordElement(el, {
            file: key,
            fileLabel: label,
            field: fieldKey,
            fieldLabel,
            sourceName: "",
            category: "",
            status: fileStatus,
          });
          if (item) entries.push(item);
        }
      }

      if (Array.isArray(raw.sources)) {
        for (const src of raw.sources) {
          if (!isPlainObject(src) || !Array.isArray(src.queries)) continue;
          const sourceName = toCleanString(
            src.name ?? src.id ?? src.source ?? src.category ?? "",
          );
          const sourceCategory = toCleanString(src.category ?? "");
          const sourceStatus = toCleanString(src.status ?? fileStatus);
          for (const el of src.queries) {
            const item = extractKeywordElement(el, {
              file: key,
              fileLabel: label,
              field: "sources.queries",
              fieldLabel: KEYWORD_FIELD_LABELS.get("sources.queries") ?? "来源检索词",
              sourceName,
              category: sourceCategory,
              status: sourceStatus,
            });
            if (item) entries.push(item);
          }
        }
      }

      return {
        summary: {
          key,
          label,
          status: fileStatus,
          count: entries.length,
          available: true,
        },
        entries,
      };
    }),
  );

  const files = [];
  const allEntries = [];
  for (const loaded of loadedFiles) {
    files.push(loaded.summary);
    for (const entry of loaded.entries) {
      allEntries.push(entry);
    }
  }

  stampSources(allEntries)
  return { files, entries: allEntries };
}

async function getAttentionBoard(library, rawParams = {}) {
  const params = isPlainObject(rawParams) ? rawParams : {};
  const legacyView = toCleanString(params.view);
  const requestedTab = toCleanString(params.tab) || new Map([["watch", "focus"], ["directory", "entities"], ["sources", "rss"]]).get(legacyView) || legacyView;
  const tab = VALID_TABS.has(requestedTab) ? requestedTab : "focus";
  const { page, pageSize } = parsePagination(params);

  const [rawCurrent, availableWeeks, entityIndex, rssBase, keywordsBase] =
    await Promise.all([
      readJsonSafe(library, CURRENT_JSON_PATH),
      listAvailableWeeks(library),
      scanEntityDirectoryIndex(library),
      loadRssSources(library, new Map()),
      loadAllKeywords(library),
    ]);

  const current = normalizeCurrentData(rawCurrent);
  const entitiesByOrigin = new Map(entityIndex.all.map(entity=>[entity.category+'/'+entity.name,entity]));
  const today = getLocalToday()
  const pausedIds = new Set([...current.buckets.paused,...current.buckets.retired
    .filter(row=>!/^\d{4}-\d\d-\d\d$/.test(row.why) || row.why>=today)].map(row=>row.source_id));
  const selectedIds = new Set(current.buckets.selected.map(row=>row.source_id));
  const decorate = row => {
    const entity = entitiesByOrigin.get(row.origin)
    const inactive = pausedIds.has(row.source_id)
    const advice = inactive ? (row.stats?.days >= 5 ? "替换" : "停止")
      : row.stats?.cited || row.stats?.ingested >= 2 ? "加强" : row.stats?.days ? "观察" : "新增";
    return {...row,decisionId:entity?.decisionId || row.source_id,entityId:entity?.id || "",
      name:entity?.name || "",advice,active:selectedIds.has(row.source_id)}
  };
  const withSources = row => {
    const ref=entitiesByOrigin.get(row.origin)
    return ref ? {...row,...dossier(library,ref,{},true)} : row
  }
  const localRows = Array.isArray(params.local) ? params.local.filter(pair=>Array.isArray(pair) &&
      typeof pair[0]==="string" && ["yes","no"].includes(pair[1])) : []
  const decisions = new Map(localRows)
  const start = new Date(today+'T00:00:00Z')
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay()+6)%7))
  const monday = start.toISOString().slice(0,10)
  const reviewedThisWeek = localRows.filter(([, , at])=>{
    if (typeof at!=='string' || !Number.isFinite(Date.parse(at))) return false
    const day = getLocalToday(new Date(at))
    return monday<=day && day<=today
  }).length
  const filterLocal = row => {
    const decision = decisions.get(row.decisionId)
    const enabled = decision ? decision==="yes" : row.active
    switch (params.state) {
      case 'on':return enabled
      case 'off':return !enabled
      case 'yes':case 'no':return params.state===decision
      case '人工指定':return decision==='yes'
      case '人工停止':return decision==='no'
      case '系统探索':case 'pending':return !decision
      case 'reviewed':return !!decision
      default:return !["新增","加强","替换","停止","观察"].includes(params.state) || params.state===row.advice
    }
  };


  const latestWeek = availableWeeks[0] ?? "";
  const requestedWeek = toCleanString(params.week);
  const selectedWeek =
    requestedWeek && availableWeeks.includes(requestedWeek)
      ? requestedWeek
      : latestWeek;

  const [latestWeekRows, selectedWeekRows] = await Promise.all([
    latestWeek ? loadWeeklyRows(library, latestWeek, current.statsMap) : Promise.resolve(null),
    selectedWeek && selectedWeek !== latestWeek
      ? loadWeeklyRows(library, selectedWeek, current.statsMap)
      : Promise.resolve(null),
  ]);

  const activeWeeklyRows =
    selectedWeek === latestWeek ? latestWeekRows : selectedWeekRows;

  const tabCounts = {
    focus: current.buckets.selected.length,
    weekly: Array.isArray(latestWeekRows) ? latestWeekRows.length : 0,
    entities: entityIndex.totalAll,
    rss: rssBase.items.length,
    keywords: keywordsBase.entries.length,
  };

  let focus = null;
  let weekly = null;
  let entities = null;
  let rss = null;
  let keywords = null;

  if (tab === "focus") {
    const requestedBucket = toCleanString(params.bucket);
    const bucket = VALID_BUCKETS.has(requestedBucket)
      ? requestedBucket
      : "selected";
    const activeRows = (current.buckets[bucket] ?? []).map(decorate).filter(filterLocal);
    const requestedSort = toCleanString(params.sort);
    const filters = {
      q: toCleanString(params.q),
      kind: toCleanString(params.kind),
      side: toCleanString(params.side),
      origin: toCleanString(params.origin),
      sort: VALID_SORTS.has(requestedSort) ? requestedSort : "default",
    };

    const facets = {
      kinds: uniqueSorted(activeRows.map((r) => r.kind)),
      sides: uniqueSorted(activeRows.map((r) => r.side)),
      origins: uniqueSorted(activeRows.map((r) => r.origin)),
    };

    const filtered = filterAndSortAttentionRows(activeRows, filters);
    const paged = paginateItems(filtered, page, pageSize);

    focus = {
      available: current.available,
      date: current.date,
      expires: current.expires,
      week: current.week,
      expanded: current.expanded,
      bucket,
      bucketCounts: {
        selected: current.buckets.selected.length,
        standby: current.buckets.standby.length,
        history: current.buckets.history.length,
        paused: current.buckets.paused.length,
        retired: current.buckets.retired.length,
        expanded: current.buckets.expanded.length,
      },
      statsSummary: current.statsSummary,
      facets,
      filters,
      items: paged.items.map(withSources),
      pagination: paged.pagination,
    };
  } else if (tab === "weekly") {
    const candidates = (Array.isArray(activeWeeklyRows) ? activeWeeklyRows : []).map(decorate);
    const preview = selectedWeek===latestWeek &&
      !['state','q','group','page','kind','side','origin','sort'].some(k=>toCleanString(params[k]))
    const rank = {'停止':0,'替换':1,'加强':2,'新增':3,'观察':4}
    const suggested = candidates.filter(row=>row.advice!=='观察' && !decisions.has(row.decisionId))
      .sort((a,b)=>rank[a.advice]-rank[b.advice] || Number(b.active)-Number(a.active) ||
        Number(!!b.entityId)-Number(!!a.entityId) || (b.score||0)-(a.score||0))
    // A reviewed item reduces this week's remaining slots. Do not refill the preview after each decision.
    const rows = preview ? suggested.slice(0,Math.max(0,8-reviewedThisWeek)) : candidates.filter(filterLocal);
    const requestedSort = toCleanString(params.sort);
    const filters = {
      q: toCleanString(params.q),
      kind: toCleanString(params.kind),
      side: toCleanString(params.side),
      origin: toCleanString(params.origin),
      sort: VALID_SORTS.has(requestedSort) ? requestedSort : "default",
    };

    const facets = {
      kinds: uniqueSorted(rows.map((r) => r.kind)),
      sides: uniqueSorted(rows.map((r) => r.side)),
      origins: uniqueSorted(rows.map((r) => r.origin)),
    };

    const filtered = filterAndSortAttentionRows(rows, filters);
    const paged = paginateItems(filtered, page, pageSize);

    weekly = {
      available: activeWeeklyRows !== null,
      selectedWeek,
      preview,reviewedThisWeek,availableSuggestions:suggested.length,
      reviewed:candidates.filter(row=>decisions.has(row.decisionId)).length,
      total:candidates.length,
      availableWeeks,
      facets,
      filters,
      items: paged.items.map(withSources),
      pagination: paged.pagination,
    };
  } else if (tab === "entities") {
    const requestedType = toCleanString(params.entityType);
    const entityType = ENTITY_CATEGORY_MAP.has(requestedType)
      ? requestedType
      : "";
    const q = toCleanString(params.q);
    const qLower = q.toLowerCase();

    const scopedRefs = entityType
      ? entityIndex.all.filter((item) => item.category === entityType)
      : entityIndex.all;

    // A full archive has thousands of Markdown files. Only open the visible page.

    const filtered = qLower
      ? scopedRefs.filter(item => [item.name, item.categoryLabel].join(" ").toLowerCase().includes(qLower))
      : scopedRefs;
    const selected = filtered.filter(filterLocal);
    selected.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    const paged = paginateItems(selected, page, pageSize);
    paged.items = await Promise.all(paged.items.map(ref => hydrateEntitySummary(library, ref)));
    entities = {
      totalAll: entityIndex.totalAll,
      countsByCategory: entityIndex.countsByCategory,
      categories: ENTITY_CATEGORIES.map(({ key, label }) => ({
        key,
        label,
        count: entityIndex.countsByCategory[key] ?? 0,
      })),
      filters: {
        q,
        entityType,
      },
      items: paged.items.map(({ searchMeta: _unused, ...rest }) => rest),
      pagination: paged.pagination,
    };
  } else if (tab === "rss") {
    const itemsWithStats = rssBase.items.map((item) => ({
      ...item,
      stats: item.id ? (current.statsMap.get(item.id) ?? null) : null,
    }));

    const statusCountMap = new Map();
    for (const item of itemsWithStats) {
      const key = item.status || "未标注";
      statusCountMap.set(key, (statusCountMap.get(key) ?? 0) + 1);
    }
    const statusCounts = Array.from(statusCountMap.entries())
      .map(([status, count]) => ({ status, count }))
      .sort((a, b) => b.count - a.count);

    const filters = {
      q: toCleanString(params.q),
      category: toCleanString(params.category),
      status: toCleanString(params.status),
    };
    const qLower = filters.q.toLowerCase();

    const filtered = itemsWithStats.filter((item) => {
      if (filters.category && item.category !== filters.category) return false;
      if (filters.status && item.status !== filters.status) return false;
      if (qLower) {
        const haystack = [item.id, item.url, item.category, item.status]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }
      return true;
    });

    const paged = paginateItems(filtered, page, pageSize);
    rss = {
      available: rssBase.available,
      totalAll: itemsWithStats.length,
      statusCounts,
      facets: {
        categories: uniqueSorted(itemsWithStats.map((item) => item.category)),
        statuses: uniqueSorted(itemsWithStats.map((item) => item.status)),
      },
      filters,
      items: paged.items,
      pagination: paged.pagination,
    };
  } else if (tab === "keywords") {
    const validFileKeys = new Set(KEYWORD_WHITELIST.map((item) => item.key));
    const requestedFile = toCleanString(params.file);
    const file = validFileKeys.has(requestedFile) ? requestedFile : "";

    const filters = {
      q: toCleanString(params.q),
      file,
      field: toCleanString(params.field),
      status: toCleanString(params.status),
      category: toCleanString(params.category),
    };
    const qLower = filters.q.toLowerCase();

    const fileScoped = file
      ? keywordsBase.entries.filter((entry) => entry.file === file)
      : keywordsBase.entries;

    const fieldKeys = uniqueSorted(fileScoped.map((entry) => entry.field));
    const facets = {
      fields: fieldKeys.map((key) => ({
        key,
        label: KEYWORD_FIELD_LABELS.get(key) ?? key,
      })),
      statuses: uniqueSorted(fileScoped.map((entry) => entry.status)),
      categories: uniqueSorted(fileScoped.map((entry) => entry.category)),
    };

    const filtered = fileScoped.filter((entry) => {
      if (filters.field && entry.field !== filters.field) return false;
      if (filters.status && entry.status !== filters.status) return false;
      if (filters.category && entry.category !== filters.category) return false;
      if (qLower) {
        const haystack = [
          entry.query,
          entry.category,
          entry.sourceName,
          entry.file,
          entry.fileLabel,
          entry.field,
          entry.fieldLabel,
          entry.status,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qLower)) return false;
      }
      return true;
    });

    const paged = paginateItems(filtered, page, pageSize);
    keywords = {
      totalAll: keywordsBase.entries.length,
      files: keywordsBase.files,
      facets,
      filters,
      items: paged.items,
      pagination: paged.pagination,
    };
  }

  return {
    tab,
    header: {
      date: current.date,
      expires: current.expires,
      week: current.week || latestWeek,
    },
    tabCounts,
    focus,
    weekly,
    entities,
    rss,
    keywords,
  };
}

export async function getAttentionEntity(library, params = {}) {
  const requested = typeof params === 'string' ? params : params?.id
  const missing = {found:false,entity:null}
  if (typeof requested !== 'string' || !ENTITY_ID_PATTERN.test(requested)) return missing
  const index = await scanEntityDirectoryIndex(library)
  const hits = index.all.filter(r=>r.id===requested || r.decisionId===requested)
  if (hits.length!==1) return missing
  const ref = hits[0]
  const detail = dossier(library,ref,params)
  if (!detail) return missing
  const summary = await hydrateEntitySummary(library,ref,false)
  const {searchMeta,...item} = summary
  const current = normalizeCurrentData(await readJsonSafe(library,CURRENT_JSON_PATH))
  const [week] = await listAvailableWeeks(library)
  const latest = await loadWeeklyRows(library,week,current.statsMap)
  const origin = ref.category+'/'+ref.name
  const pool = [...(latest||[]),...current.buckets.history,...current.buckets.selected]
  const match = pool.findLast(row=>row.origin===origin)
  const judgment = match && /^[a-z0-9-]+$/.test(match.ref) && /^[1-9]\d*$/.test(match.version)
    ? '/research/judgment-'+match.ref+'?v='+match.version : ''
  const cfg = await readJsonSafe(library,WIKI_ENTITIES_DIR+'/'+origin+'/fetch.json')
  const day = getLocalToday()
  const inPlan = current.date <= day && day <= current.expires && current.buckets.selected.some(row=>row.origin===origin)
  const tracked = isPlainObject(cfg) ? cfg.fetch===true : inPlan
  return {found:true,entity:{...item,...detail,judgment,tracked,reason:judgment ? match.why : ''}}
}

export function attentionQueries(library) {
  return {
    "columnSocial.attention": async (params = {}) =>
      getAttentionBoard(library, params),
    "columnSocial.attention.sourceCheck": opts => checkSource(library,opts),
    "columnSocial.attention.entity": async (params = {}) =>
      getAttentionEntity(library, params),
  };
}

// A changed source must never inherit an earlier edit. Distinguish exact duplicates as well.
function stampSources(items) {
  const repeats = new Map(), day = getLocalToday()
  for (const item of items) {
    const {stats, ...identity} = item
    const stem = signature(identity)
    const n = (repeats.get(stem)||0)+1
    repeats.set(stem,n)
    item.configId = 'cfg-'+signature([stem,n])
    if (!item.file) item.format = 'rss'
    else if (item.field==='sections') item.format = 'section'
    else if (item.field==='subreddits') item.format='subreddit'
    else if (item.file.startsWith('arxiv')) item.format='arxiv'
    else if (item.file.startsWith('web_')) item.format='web'
    else {
      const channel=item.file.split('_')[0]
      item.format=channel+((item.field==='tech_queries'||item.file.endsWith('_tech'))?'-tech':'')
    }
    item.enabled = item.status==='active' && (!item.expires || item.expires>=day)
  }
}

async function checkSource(library, opts) {
  if (!isPlainObject(opts) || typeof opts.format!=='string' || typeof opts.id!=='string' ||
      typeof opts.text!=='string' || !opts.text || opts.text.length>2000) throw new Error('来源参数无效。')
  const rows = ['rss','url'].includes(opts.format)
    ? (await loadRssSources(library,new Map())).items : (await loadAllKeywords(library)).entries
  const normalize = value => {
    if (opts.format==='rss' || opts.format==='url') {
      try {return new URL(value).toString().toLowerCase()} catch {return ''}
    }
    return value.trim().toLowerCase()
  }
  const day=getLocalToday()
  const duplicate = rows.some(row=>row.format===opts.format && row.configId!==opts.id &&
    row.status!=='archived' && (!row.expires || row.expires>=day) && normalize(row.url||row.query||'')===normalize(opts.text))
  const stale = opts.id.startsWith('cfg-') && !rows.some(row=>row.configId===opts.id && row.format===opts.format)
  return {duplicate,stale}
}
