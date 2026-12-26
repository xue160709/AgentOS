import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Library } from '../../library.mjs';
import { ontologyQueries } from '../ontology.mjs';
import { createOntologyFixture, current, legacy } from './fixture.mjs';

function ok(result) {
  assert.equal(
    result.problem,
    undefined,
    result.problem === undefined ? undefined : JSON.stringify(result.problem),
  );
  assert.notEqual(result.data, undefined);
  return result.data;
}

test('ontology catalog, graph, and concept queries', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ontology-test-')));
  let library;
  let agent;
  t.after(() => {
    try {
      agent?.close();
    } finally {
      try {
        library?.close();
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    }
  });

  const { root, reader } = createOntologyFixture(base);
  library = new Library(root);
  agent = new Library(reader);
  library.agent = agent;

  const q = ontologyQueries(library);

  const catalog = ok(q['columnOntology.catalog']({}));
  assert.equal(catalog.all, 3);
  assert.equal(catalog.unresolved, 1);
  assert.equal(catalog.used, 2);

  const filtered = ok(q['columnOntology.catalog']({ q: '测试简称' }));
  assert.equal(filtered.items[0].id, current);

  const graph = ok(q['columnOntology.graph']('tech', 'org', '显式', 0));
  assert.equal(graph.edges[0].reason, '显式登记');

  const concept = ok(q['columnOntology.concept']('tech', legacy));
  assert.equal(concept.id, current);
});

test('ontology article and activity queries', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ontology-test-')));
  let library;
  let agent;
  t.after(() => {
    try {
      agent?.close();
    } finally {
      try {
        library?.close();
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    }
  });

  const { root, reader } = createOntologyFixture(base);
  library = new Library(root);
  agent = new Library(reader);
  library.agent = agent;

  const q = ontologyQueries(library);

  const same = ok(q['columnOntology.article']('same'));
  assert.deepEqual(
    same.map((n) => `${n.namespace}:${n.id}`).sort(),
    ['org:duplicate', `tech:${current}`],
  );

  for (const key of ['same-hash', 'stale', 'absent']) {
    assert.deepEqual(ok(q['columnOntology.article'](key)), []);
  }

  const activity = ok(
    q['columnOntology.activity']({
      namespace: 'tech',
      id: legacy,
      month: '2025-01',
    }),
  );
  assert.equal(activity.items[0].id, 's2');
});

test('ontology single-root restrictions and symlink escape protection', (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ontology-test-')));
  const escaped = realpathSync(mkdtempSync(join(tmpdir(), 'ontology-test-')));
  let library;
  let escapedLibrary;
  t.after(() => {
    try {
      escapedLibrary?.close();
    } finally {
      try {
        library?.close();
      } finally {
        try {
          rmSync(escaped, { recursive: true, force: true });
        } finally {
          rmSync(base, { recursive: true, force: true });
        }
      }
    }
  });

  const { root } = createOntologyFixture(base);
  library = new Library(root);

  const q = ontologyQueries(library);

  const catalog = ok(q['columnOntology.catalog']({}));
  assert.equal(catalog.all, 3);

  const activity = q['columnOntology.activity']({});
  assert.ok(activity.problem);

  const gaps = q['columnOntology.gaps']();
  assert.ok(gaps.problem);

  symlinkSync(join(root, 'Core-Ontology'), join(escaped, 'Core-Ontology'));
  escapedLibrary = new Library(escaped);
  const escapedQuery = ontologyQueries(escapedLibrary);
  const escapedCatalog = escapedQuery['columnOntology.catalog']({});
  assert.ok(escapedCatalog.problem);
});
