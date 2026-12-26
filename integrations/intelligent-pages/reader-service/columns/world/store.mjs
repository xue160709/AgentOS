export const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_OFFSET = 1_000_000;
const DEFAULT_PARAM_MAX = 256;
const DRIVE_PREFIX_RE = /^[A-Za-z]:/;

function validateRelativePath(raw, allowEmpty = false) {
  if (typeof raw !== 'string') {
    throw new TypeError('Path must be a string');
  }
  if (raw === '') {
    if (allowEmpty) return '';
    throw new Error('Empty relative path is not allowed');
  }
  if (
    raw.includes('\0') ||
    raw.includes('\\') ||
    raw.startsWith('/') ||
    DRIVE_PREFIX_RE.test(raw)
  ) {
    throw new Error('Unsafe path rejected');
  }
  const segments = raw.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new Error('Unsafe path segment rejected');
    }
  }
  return segments.join('/');
}

function cleanText(value) {
  if (typeof value === 'string') {
    return value.replace(/\0/g, '').trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return '';
}

export function createStore(library) {
  if (!library || typeof library !== 'object') {
    throw new TypeError('Read-only library host is required');
  }

  function join(...parts) {
    const segments = [];
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (typeof part !== 'string') {
        throw new TypeError('Path part must be a string');
      }
      if (part === '') {
        if (i === 0) continue;
        throw new Error('Empty path segment is only allowed as the first part');
      }
      segments.push(validateRelativePath(part, false));
    }
    return segments.join('/');
  }

  function readBuffer(target) {
    if (typeof library.bytes !== 'function') {
      return null;
    }
    const raw = library.bytes(target, MAX_FILE_BYTES);
    if (raw == null) {
      return null;
    }
    const buf = Buffer.isBuffer(raw)
      ? raw
      : raw instanceof Uint8Array
        ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
        : null;
    if (!buf) {
      throw new TypeError('Host bytes() must return a Buffer or null');
    }
    if (buf.byteLength > MAX_FILE_BYTES) {
      throw new Error('File exceeds 32MiB limit');
    }
    return buf;
  }

  function json(name) {
    const target = validateRelativePath(name, false);
    if (typeof library.json === 'function') {
      const value = library.json(target, MAX_FILE_BYTES);
      if (value == null) throw new Error('unavailable_json');
      return value;
    }
    const buf = readBuffer(target);
    if (!buf) {
      return null;
    }
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    return JSON.parse(text);
  }

  function rows(name, visit) {
    const target = validateRelativePath(name, false);
    const hasVisit = typeof visit === 'function';
    if (visit !== undefined && !hasVisit) {
      throw new TypeError('visit must be a function');
    }
    const buf = readBuffer(target);
    if (!buf) {
      throw new Error('unavailable_rows');
    }
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    const collected = hasVisit ? null : [];
    let count = 0;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const row = JSON.parse(line);
      if (hasVisit) {
        visit(row, count);
      } else {
        collected.push(row);
      }
      count += 1;
    }
    return hasVisit ? count : collected;
  }

  function collection(dir, visit) {
    const targetDir = validateRelativePath(dir, true);
    const hasVisit = typeof visit === 'function';
    if (visit !== undefined && !hasVisit) {
      throw new TypeError('visit must be a function');
    }
    if (typeof library.entries !== 'function') {
      return hasVisit ? 0 : [];
    }
    const rawEntries = library.entries(targetDir, true);
    if (!Array.isArray(rawEntries)) {
      return hasVisit ? 0 : [];
    }

    const fileNames = [];
    for (const entry of rawEntries) {
      if (!entry || typeof entry.name !== 'string') continue;
      if (typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink()) continue;
      if (typeof entry.isFile === 'function' && !entry.isFile()) continue;
      if (!entry.name.endsWith('.jsonl')) continue;
      if (
        entry.name.includes('/') ||
        entry.name.includes('\\') ||
        entry.name.includes('\0') ||
        entry.name === '.' ||
        entry.name === '..'
      ) {
        continue;
      }
      fileNames.push(entry.name);
    }

    fileNames.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const collected = hasVisit ? null : [];
    let total = 0;
    for (const fileName of fileNames) {
      const filePath = targetDir === '' ? fileName : join(targetDir, fileName);
      if (hasVisit) {
        total += rows(filePath, (row) => {
          visit(row, fileName);
        });
      } else {
        for (const row of rows(filePath)) {
          collected.push(row);
        }
      }
    }
    return hasVisit ? total : collected;
  }

  function database(file, run) {
    const target = validateRelativePath(file, false);
    if (typeof run !== 'function') {
      throw new TypeError('run must be a function');
    }
    if (typeof library.database !== 'function') {
      return null;
    }
    const db = library.database(target);
    if (db == null) {
      throw new Error('unavailable_database');
    }
    return run(db);
  }

  function resolveSnapshotEntry(safeRoot, entry) {
    let rawPath;
    let explicitDir;
    if (typeof entry === 'string') {
      rawPath = entry;
      explicitDir = undefined;
    } else if (Array.isArray(entry)) {
      rawPath = entry[0];
      explicitDir = entry.length > 1 ? Boolean(entry[1]) : undefined;
    } else if (entry && typeof entry === 'object') {
      rawPath = entry.path ?? entry.name ?? entry.file;
      if ('isDirectory' in entry) {
        explicitDir = Boolean(entry.isDirectory);
      } else if ('dir' in entry) {
        explicitDir = Boolean(entry.dir);
      } else {
        explicitDir = undefined;
      }
    } else {
      throw new TypeError('Invalid snapshot file descriptor');
    }

    const normalized = validateRelativePath(rawPath, true);
    let target;
    if (safeRoot === '') {
      target = normalized;
    } else if (normalized === '') {
      target = safeRoot;
    } else if (normalized === safeRoot || normalized.startsWith(`${safeRoot}/`)) {
      target = normalized;
    } else {
      target = join(safeRoot, normalized);
    }
    return { target, explicitDir };
  }

  function inspectStamp(target, explicitDir) {
    if (typeof library.inspect !== 'function') {
      return 'no-inspect';
    }
    let result = null;
    if (typeof explicitDir === 'boolean') {
      result = library.inspect(target, explicitDir);
    } else if (target === '') {
      result = library.inspect('', true);
    } else {
      result = library.inspect(target, false);
      if (result == null) {
        result = library.inspect(target, true);
      }
    }
    if (!result || !result.info) {
      return 'missing';
    }
    const info = result.info;
    const kind =
      typeof info.isDirectory === 'function'
        ? info.isDirectory()
          ? 'd'
          : 'f'
        : typeof explicitDir === 'boolean'
          ? explicitDir
            ? 'd'
            : 'f'
          : 'u';
    const size = Number.isFinite(info.size) ? info.size : 0;
    const mtime = Number.isFinite(info.mtimeMs)
      ? info.mtimeMs
      : info.mtime instanceof Date
        ? info.mtime.getTime()
        : 0;
    const ctime = Number.isFinite(info.ctimeMs) ? info.ctimeMs : 0;
    return `${kind}:${size}:${mtime}:${ctime}`;
  }

  function snapshot(build) {
    if (typeof build !== 'function') {
      throw new TypeError('build must be a function');
    }
    const cache = new Map();
    return function loadSnapshot(root = '', files = [], refresh = false) {
      const safeRoot = validateRelativePath(root ?? '', true);
      const list = Array.isArray(files) ? files : files == null ? [] : [files];
      const descriptors = list.map((entry) => resolveSnapshotEntry(safeRoot, entry));
      const key = `${safeRoot}\0${descriptors.map((d) => `${d.target}:${d.explicitDir ?? ''}`).join('\0')}`;
      const stamp = descriptors
        .map((d) => `${d.target}=${inspectStamp(d.target, d.explicitDir)}`)
        .join('|');

      if (!refresh) {
        const cached = cache.get(key);
        if (cached && cached.stamp === stamp) {
          return cached.value;
        }
      }

      const value = build(
        safeRoot,
        descriptors.map((d) => d.target),
      );
      cache.set(key, { stamp, value });
      return value;
    };
  }

  function param(value, max = DEFAULT_PARAM_MAX) {
    const limit =
      typeof max === 'number' && Number.isFinite(max) && max >= 0
        ? Math.floor(max)
        : DEFAULT_PARAM_MAX;
    if (typeof value === 'string') {
      return value.replace(/\0/g, '').trim().slice(0, limit);
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value).slice(0, limit);
    }
    if (typeof value === 'boolean') {
      return String(value).slice(0, limit);
    }
    return '';
  }

  function optional(warnings, label, load, fallback) {
    try {
      if (typeof load !== 'function') {
        throw new TypeError('load must be a function');
      }
      return load();
    } catch {
      if (Array.isArray(warnings)) {
        const safeLabel = param(label, 128) || 'optional';
        warnings.push(`${safeLabel}暂时无法读取，请检查对应的本地资料。`);
      }
      return fallback;
    }
  }

  function offset(n) {
    if (typeof n === 'number') {
      if (!Number.isFinite(n) || n <= 0) return 0;
      return Math.min(Math.floor(n), MAX_OFFSET);
    }
    if (typeof n === 'string') {
      const trimmed = n.trim();
      if (!trimmed) return 0;
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed <= 0) return 0;
      return Math.min(Math.floor(parsed), MAX_OFFSET);
    }
    return 0;
  }

  function parse(value, fallback) {
    if (value == null) return fallback;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) return fallback;
      try {
        return JSON.parse(trimmed) ?? fallback;
      } catch {
        return fallback;
      }
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      const text = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .trim();
      if (!text) return fallback;
      try {
        return JSON.parse(text) ?? fallback;
      } catch {
        return fallback;
      }
    }
    if (typeof value === 'object') {
      return value;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : fallback;
    }
    if (typeof value === 'boolean') {
      return value;
    }
    return fallback;
  }

  function refKey(ns, id) {
    const left = param(ns);
    const right = param(id);
    if (!left && !right) return '';
    return `${left}:${right}`;
  }

  function nameRef(row) {
    if (!row || typeof row !== 'object') {
      return { namespace: '', id: '', name: '' };
    }
    const namespace = cleanText(row.namespace ?? row.ns);
    const id = cleanText(row.id);
    const name = cleanText(row.zh) || cleanText(row.label) || id;
    return { namespace, id, name };
  }

  return Object.freeze({
    json,
    rows,
    collection,
    database,
    snapshot,
    optional,
    param,
    offset,
    parse,
    refKey,
    nameRef,
    join,
  });
}
