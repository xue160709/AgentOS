import { checkedCall, type HostCall } from "../../host";
import { createEmptyData, normalizeStoredData, isValidDateStr, isValidFollowerCount } from "./analytics";
import { ALL_PLATFORM_IDS, PLATFORMS, resolvePlatformId, isPlatformId } from "./platforms";
import type {
  FollowersData,
  ImportEntry,
  ImportParseResult,
  ImportRowError,
  PlatformId,
} from "./types";

const HEADER = "日期,平台,粉丝总数";
export const CSV_TEMPLATE = HEADER + "\n" + PLATFORMS.map(p=>','+p.name+',\n').join('');

const DATE_HEADER_ALIASES = new Set(["date", "日期", "统计日期", "day"]);
const PLATFORM_HEADER_ALIASES = new Set([
  "platform",
  "平台",
  "平台id",
  "渠道",
  "source",
]);
const COUNT_HEADER_ALIASES = new Set([
  "followers",
  "count",
  "total",
  "fans",
  "粉丝数",
  "粉丝总数",
  "总粉丝",
  "总粉丝数",
]);

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

function splitDelimitedLine(
  line: string,
  delimiter: "," | "\t",
): { readonly fields: string[]; readonly error: string | null } {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (line.charAt(i + 1) === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"' && current.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }

  if (inQuotes) {
    return { fields: [], error: "引号未闭合" };
  }
  fields.push(current);
  return { fields, error: null };
}

function detectDelimiter(lines: readonly string[]): "csv" | "tsv" {
  for (const line of lines) {
    if (line.trim().length > 0) {
      return line.includes("\t") ? "tsv" : "csv";
    }
  }
  return "csv";
}

function headerColumns(fields: readonly string[]): number[] | null {
  const normalized = fields.map(s=>s.trim().toLowerCase());
  const columns = [DATE_HEADER_ALIASES,PLATFORM_HEADER_ALIASES,COUNT_HEADER_ALIASES]
    .map(set=>normalized.findIndex(s=>set.has(s)));
  return columns.every(i=>i>=0) ? columns : null;
}

export function parseFollowerInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(trimmed)) {
    return null;
  }
  const cleaned = trimmed.replace(/,/g, "");
  const num = Number(cleaned);
  if (!Number.isSafeInteger(num) || num < 0) {
    return null;
  }
  return num;
}

export function parseCsvOrTsv(
  rawText: string,
  existingData: FollowersData,
): ImportParseResult {
  const normalized = stripBom(rawText).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawLines = normalized.split("\n");
  const delimiterKind = detectDelimiter(rawLines);
  const sep: "," | "\t" = delimiterKind === "tsv" ? "\t" : ",";

  const errors: ImportRowError[] = [];
  const entries: ImportEntry[] = [];
  let hasHeader = false;
  let columns = [0,1,2];
  let width = 3;
  let seenFirstNonEmpty = false;
  let totalDataRows = 0;

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i] ?? "";
    const lineNumber = i + 1;
    if (rawLine.trim().length === 0) {
      continue;
    }

    const parsed = splitDelimitedLine(rawLine, sep);
    if (parsed.error !== null) {
      seenFirstNonEmpty = true;
      totalDataRows += 1;
      errors.push({
        lineNumber,
        rawLine,
        message: `格式解析失败：${parsed.error}`,
      });
      continue;
    }

    if (!seenFirstNonEmpty) {
      seenFirstNonEmpty = true;
      const header = headerColumns(parsed.fields);
      if (header) {
        columns = header;
        width = parsed.fields.length;
        hasHeader = true;
        continue;
      }
    }

    totalDataRows += 1;

    if (parsed.fields.length !== width) {
      errors.push({
        lineNumber,
        rawLine,
        message: `应包含 ${width} 列（含日期、平台、粉丝总数），当前为 ${parsed.fields.length} 列`,
      });
      continue;
    }

    const rawDate = (parsed.fields[columns[0]] ?? "").trim();
    const rawPlatform = (parsed.fields[columns[1]] ?? "").trim();
    const rawCount = (parsed.fields[columns[2]] ?? "").trim();

    if (hasHeader && !rawDate && !rawCount && resolvePlatformId(rawPlatform)) {
      totalDataRows--;
      continue;
    }
    const rowProblems: string[] = [];

    if (!isValidDateStr(rawDate)) {
      rowProblems.push(`日期格式无效（需 YYYY-MM-DD）："${rawDate}"`);
    }

    const platform = resolvePlatformId(rawPlatform);
    if (platform === null) {
      rowProblems.push(`不支持的平台："${rawPlatform}"`);
    }

    const count = parseFollowerInteger(rawCount);
    if (count === null) {
      rowProblems.push(`粉丝总数必须为非负整数："${rawCount}"`);
    }

    if (rowProblems.length > 0 || platform === null || count === null) {
      errors.push({
        lineNumber,
        rawLine,
        message: rowProblems.join("；"),
      });
      continue;
    }

    entries.push({
      lineNumber,
      date: rawDate,
      platform,
      count,
    });
  }

  const uniqueKeys = new Set<string>();
  let inBatchDuplicateCount = 0;
  let overwriteCount = 0;
  let newCount = 0;

  for (const entry of entries) {
    const key = `${entry.platform}::${entry.date}`;
    if (uniqueKeys.has(key)) {
      inBatchDuplicateCount += 1;
    } else {
      uniqueKeys.add(key);
      if (Object.prototype.hasOwnProperty.call(existingData[entry.platform], entry.date)) {
        overwriteCount += 1;
      } else {
        newCount += 1;
      }
    }
  }

  return {
    delimiter: delimiterKind,
    hasHeader,
    totalDataRows,
    entries,
    errors,
    newCount,
    overwriteCount,
    inBatchDuplicateCount,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportToCsv(
  data: FollowersData,
  platforms: readonly PlatformId[],
): { readonly csv: string; readonly rowCount: number } {
  const rows: Array<{ readonly date: string; readonly platform: PlatformId; readonly count: number }> = [];

  for (const platform of platforms) {
    if (!isPlatformId(platform)) throw Error("无法识别导出平台。");
    const recordMap = data[platform];
    for (const [date, count] of Object.entries(recordMap)) {
      if (!isValidDateStr(date) || !isValidFollowerCount(count)) throw Error("记录含非法日期或数量，已停止导出。");
      rows.push({ date, platform, count });
    }
  }

  const platformOrder = new Map<PlatformId, number>();
  platforms.forEach((p, idx) => platformOrder.set(p, idx));

  rows.sort((a, b) => {
    if (a.date !== b.date) {
      return a.date.localeCompare(b.date);
    }
    return (platformOrder.get(a.platform) ?? 0) - (platformOrder.get(b.platform) ?? 0);
  });

  const lines: string[] = [HEADER];
  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(row.date),
        escapeCsvCell(row.platform),
        String(row.count),
      ].join(","),
    );
  }

  return {
    csv: `${lines.join("\n")}\n`,
    rowCount: rows.length,
  };
}

// 只解析用户显式选择的导出文件，不访问其他应用的浏览器存储。整批校验完成后再预览覆盖范围。
export function combineFollowerFiles(files: readonly string[]): string {
  const lines: string[] = ['日期,平台,粉丝总数']
  for (const [index, input] of files.entries()) {
    const raw = stripBom(input).trim()
    const csv = raw.startsWith('{') ? exportToCsv(normalizeStoredData(JSON.parse(raw)), ALL_PLATFORM_IDS).csv : raw
    const parsed = parseCsvOrTsv(csv, createEmptyData())
    if (parsed.errors.length) throw Error('第 '+(index+1)+' 个文件第 '+parsed.errors[0].lineNumber+' 行有误。请检查日期、平台和粉丝总数。')
    if (!parsed.entries.length) throw Error('第 '+(index+1)+' 个文件没有可导入的记录。')
    for (const row of parsed.entries) lines.push([row.date,row.platform,row.count].join(','))
  }
  return lines.join('\n')
}

// The host owns the file picker and adds the UTF-8 BOM. Only typed fields are exported.
export async function exportFollowerFile(call:HostCall, title:'粉丝模板'|'粉丝记录', data:FollowersData, platforms:readonly PlatformId[]) {
  const {csv:text,rowCount} = title==='粉丝模板' ? {csv:CSV_TEMPLATE,rowCount:0} : exportToCsv(data,platforms)
  if (title==='粉丝记录' && !rowCount) return {status:'empty',rowCount}
  const saved = await checkedCall(call,'exportCsv',{title,text})
  if (saved!==true && saved!==false) throw Error('未收到导出回执，请核对文件。')
  return {status:saved?'saved':'canceled',rowCount}
}
