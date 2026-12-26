import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, MAX_FILE_BYTES } from './store.mjs';

function makeDirent(name, { file = true, directory = false, symlink = false } = {}) {
  return {
    name,
    isFile: () => file && !directory && !symlink,
    isDirectory: () => directory && !symlink,
    isSymbolicLink: () => symlink,
  };
}

describe('store security boundaries', () => {
  it('returns a frozen helper collection and requires a library host', () => {
    assert.throws(() => createStore(null), TypeError);
    assert.throws(() => createStore(undefined), TypeError);
    const store = createStore({});
    assert.equal(Object.isFrozen(store), true);
  });

  it('join allows leading empty string and rejects traversal, absolute, and unsafe paths', () => {
    const store = createStore({});

    assert.equal(store.join(), '');
    assert.equal(store.join(''), '');
    assert.equal(store.join('', 'world', 'state.json'), 'world/state.json');
    assert.equal(store.join('', 'nested/dir', 'file.jsonl'), 'nested/dir/file.jsonl');
    assert.equal(store.join('domains', 'ai.json'), 'domains/ai.json');

    const badCalls = [
      () => store.join('/etc/passwd'),
      () => store.join('', '/etc/passwd'),
      () => store.join('a', '/b'),
      () => store.join('..', 'secret.json'),
      () => store.join('a', '../secret.json'),
      () => store.join('a/../b'),
      () => store.join('.'),
      () => store.join('./a'),
      () => store.join('a', '.'),
      () => store.join('a\\b'),
      () => store.join('C:/Windows/win.ini'),
      () => store.join('C:\\Windows\\win.ini'),
      () => store.join('a\0b.json'),
      () => store.join('a', ''),
      () => store.join('a//b'),
      () => store.join('a/'),
      () => store.join(null),
      () => store.join('', 123),
    ];

    for (const call of badCalls) {
      assert.throws(call);
    }
  });

  it('blocks unsafe paths before invoking library host methods', () => {
    let calls = 0;
    const store = createStore({
      json() {
        calls += 1;
        return {};
      },
      bytes() {
        calls += 1;
        return Buffer.from('');
      },
      entries() {
        calls += 1;
        return [];
      },
      database() {
        calls += 1;
        return {};
      },
      inspect() {
        calls += 1;
        return { info: { size: 1, mtimeMs: 1 } };
      },
    });

    assert.throws(() => store.json('../secret.json'));
    assert.throws(() => store.json('/abs.json'));
    assert.throws(() => store.json(''));
    assert.throws(() => store.rows('../secret.jsonl', () => {}));
    assert.throws(() => store.rows('/abs.jsonl', () => {}));
    assert.throws(() => store.collection('../dir', () => {}));
    assert.throws(() => store.collection('/etc', () => {}));
    assert.throws(() => store.database('../world.db', () => {}));
    assert.throws(() => store.database('', () => {}));

    const snap = store.snapshot(() => 'ok');
    assert.throws(() => snap('../outside', ['a.json']));
    assert.throws(() => snap('', ['../outside.json']));
    assert.throws(() => snap('', ['/abs.json']));

    assert.equal(calls, 0);
  });

  it('enforces the 32MiB file limit on json and rows', () => {
    const limits = [];
    const store = createStore({
      json(rel, limit) {
        limits.push(['json', rel, limit]);
        return { ok: true };
      },
      bytes(rel, limit) {
        limits.push(['bytes', rel, limit]);
        if (rel === 'oversize.jsonl') {
          return Buffer.alloc(MAX_FILE_BYTES + 1);
        }
        return Buffer.from('{"id":1}\n');
      },
    });

    assert.deepEqual(store.json('world.json'), { ok: true });
    assert.equal(store.rows('ok.jsonl', () => {}), 1);
    assert.throws(() => store.rows('oversize.jsonl', () => {}), /32MiB/);

    assert.equal(MAX_FILE_BYTES, 32 * 1024 * 1024);
    assert.deepEqual(limits, [
      ['json', 'world.json', 32 * 1024 * 1024],
      ['bytes', 'ok.jsonl', 32 * 1024 * 1024],
      ['bytes', 'oversize.jsonl', 32 * 1024 * 1024],
    ]);
  });

  it('database delegates to host read-only connection without closing it', () => {
    let closed = false;
    const fakeDb = {
      query: (sql) => [{ sql, value: 42 }],
      close() {
        closed = true;
      },
    };
    const store = createStore({
      database(rel) {
        return rel === 'allowed.db' ? fakeDb : null;
      },
    });

    const result = store.database('allowed.db', (db) => db.query('SELECT 42'));
    assert.deepEqual(result, [{ sql: 'SELECT 42', value: 42 }]);
    assert.equal(closed, false);

    let ran = false;
    assert.throws(() => store.database('denied.db', () => {
      ran = true;
      return 'should-not-run';
    }), /unavailable_database/);
    assert.equal(ran, false);
  });

  it('sanitizes param and clamps offset to [0, 1_000_000]', () => {
    const store = createStore({});

    assert.equal(store.param('  hello\0world  '), 'helloworld');
    assert.equal(store.param('a'.repeat(400)).length, 256);
    assert.equal(store.param('abcdef', 4), 'abcd');
    assert.equal(store.param(null), '');
    assert.equal(store.param(undefined), '');
    assert.equal(store.param({ a: 1 }), '');
    assert.equal(store.param(42), '42');

    assert.equal(store.offset(0), 0);
    assert.equal(store.offset(15.9), 15);
    assert.equal(store.offset(' 250 '), 250);
    assert.equal(store.offset(-10), 0);
    assert.equal(store.offset(NaN), 0);
    assert.equal(store.offset(Infinity), 0);
    assert.equal(store.offset('not-a-number'), 0);
    assert.equal(store.offset(true), 0);
    assert.equal(store.offset(1_000_000), 1_000_000);
    assert.equal(store.offset(9_999_999), 1_000_000);
  });
});

describe('store sorting and jsonl reading', () => {
  it('collection reads only safe regular .jsonl files in deterministic filename order', () => {
    const readOrder = [];
    const files = new Map([
      ['updates/02.jsonl', '\uFEFF{"n":1}\r\n\r\n{"n":2}\r\n'],
      ['updates/10.jsonl', '{"n":3}\n'],
      ['updates/2.jsonl', '{"n":4}\n'],
      ['updates/B.jsonl', '{"n":5}\n'],
      ['updates/a.jsonl', '{"n":6}\n'],
    ]);

    const store = createStore({
      entries(dir, withTypes) {
        assert.equal(dir, 'updates');
        assert.equal(withTypes, true);
        return [
          makeDirent('a.jsonl'),
          makeDirent('2.jsonl'),
          makeDirent('B.jsonl'),
          makeDirent('10.jsonl'),
          makeDirent('02.jsonl'),
          makeDirent('notes.json'),
          makeDirent('subdir.jsonl', { file: false, directory: true }),
          makeDirent('link.jsonl', { file: true, symlink: true }),
          makeDirent('../escape.jsonl'),
        ];
      },
      bytes(rel) {
        readOrder.push(rel);
        const content = files.get(rel);
        return content == null ? null : Buffer.from(content, 'utf8');
      },
    });

    const visited = [];
    const count = store.collection('updates', (row, fileName) => {
      visited.push({ row, fileName });
    });

    assert.equal(count, 6);
    assert.deepEqual(readOrder, [
      'updates/02.jsonl',
      'updates/10.jsonl',
      'updates/2.jsonl',
      'updates/B.jsonl',
      'updates/a.jsonl',
    ]);
    assert.deepEqual(
      visited.map((item) => item.row.n),
      [1, 2, 3, 4, 5, 6],
    );
  });

  it('collection supports root empty directory and missing directories', () => {
    const store = createStore({
      entries(dir) {
        if (dir === '') {
          return [makeDirent('b.jsonl'), makeDirent('a.jsonl')];
        }
        return null;
      },
      bytes(rel) {
        if (rel === 'a.jsonl') return Buffer.from('{"k":"a"}\n');
        if (rel === 'b.jsonl') return Buffer.from('{"k":"b"}\n');
        return null;
      },
    });

    const rows = store.collection('');
    assert.deepEqual(rows, [{ k: 'a' }, { k: 'b' }]);
    assert.deepEqual(store.collection('missing'), []);
  });
});

describe('store snapshot caching', () => {
  it('caches within a request, invalidates on stat change, and rebuilds on refresh=true', () => {
    const stats = new Map([
      ['world.json', { size: 100, mtimeMs: 1000 }],
      ['domains', { size: 64, mtimeMs: 2000, isDirectory: () => true }],
    ]);

    const library = {
      inspect(name, isDirectory) {
        const info = stats.get(name);
        if (!info) return null;
        const entryIsDir = typeof info.isDirectory === 'function' ? info.isDirectory() : false;
        if (entryIsDir !== isDirectory) return null;
        return { info };
      },
    };

    const store = createStore(library);
    let buildCount = 0;
    const loadWorld = store.snapshot((root, files) => {
      buildCount += 1;
      return { buildCount, root, files };
    });

    const first = loadWorld('', ['world.json', 'domains']);
    const second = loadWorld('', ['world.json', 'domains'], false);
    assert.equal(buildCount, 1);
    assert.strictEqual(first, second);

    const refreshed = loadWorld('', ['world.json', 'domains'], true);
    assert.equal(buildCount, 2);
    assert.notStrictEqual(refreshed, first);

    const afterRefresh = loadWorld('', ['world.json', 'domains'], false);
    assert.equal(buildCount, 2);
    assert.strictEqual(afterRefresh, refreshed);

    stats.set('world.json', { size: 105, mtimeMs: 1001 });
    const invalidated = loadWorld('', ['world.json', 'domains'], false);
    assert.equal(buildCount, 3);
    assert.notStrictEqual(invalidated, refreshed);

    const nextRequestStore = createStore(library);
    let nextRequestBuilds = 0;
    const nextLoadWorld = nextRequestStore.snapshot(() => {
      nextRequestBuilds += 1;
      return { nextRequestBuilds };
    });
    nextLoadWorld('', ['world.json', 'domains']);
    assert.equal(nextRequestBuilds, 1);
  });
});

describe('store degradation and reference helpers', () => {
  it('optional degrades gracefully on failure without leaking internal error details', () => {
    const store = createStore({});
    const warnings = [];

    const ok = store.optional(warnings, 'metrics', () => ({ total: 5 }), { total: 0 });
    assert.deepEqual(ok, { total: 5 });
    assert.equal(warnings.length, 0);

    const degraded = store.optional(
      warnings,
      'research',
      () => {
        throw new Error('ENOENT: /private/secret/path.json');
      },
      [],
    );
    assert.deepEqual(degraded, []);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].includes('research'), true);
    assert.equal(warnings[0].includes('/private/secret/path.json'), false);
    assert.equal(warnings[0].includes('ENOENT'), false);

    const withoutArray = store.optional(
      null,
      'silent',
      () => {
        throw new Error('boom');
      },
      'fallback',
    );
    assert.equal(withoutArray, 'fallback');
  });

  it('parse handles valid JSON, Buffers, pre-parsed objects, and invalid fallback', () => {
    const store = createStore({});

    assert.deepEqual(store.parse('{"a":1}', {}), { a: 1 });
    assert.deepEqual(store.parse(Buffer.from('[1,2,3]'), []), [1, 2, 3]);
    assert.deepEqual(store.parse({ already: true }, {}), { already: true });
    assert.deepEqual(store.parse('{broken', { fallback: true }), { fallback: true });
    assert.deepEqual(store.parse('', []), []);
    assert.equal(store.parse(null, 'none'), 'none');
    assert.equal(store.parse(undefined, 'none'), 'none');
  });

  it('refKey joins with colon and nameRef prefers zh, then label, then id', () => {
    const store = createStore({});

    assert.equal(store.refKey('domain', 'ai'), 'domain:ai');
    assert.equal(store.refKey(' paper ', ' 101 '), 'paper:101');
    assert.equal(store.refKey('', ''), '');

    assert.deepEqual(
      store.nameRef({ namespace: 'domain', id: 'ai', zh: '人工智能', label: 'AI' }),
      { namespace: 'domain', id: 'ai', name: '人工智能' },
    );
    assert.deepEqual(
      store.nameRef({ namespace: 'domain', id: 'ai', zh: '   ', label: 'AI' }),
      { namespace: 'domain', id: 'ai', name: 'AI' },
    );
    assert.deepEqual(
      store.nameRef({ namespace: 'domain', id: 'ai', zh: null, label: '' }),
      { namespace: 'domain', id: 'ai', name: 'ai' },
    );
    assert.deepEqual(store.nameRef(null), { namespace: '', id: '', name: '' });
  });
});
