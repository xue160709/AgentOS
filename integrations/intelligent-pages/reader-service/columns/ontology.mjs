import { join } from 'node:path';
import { validId, visible } from '../link-records.mjs';
import { createData } from './world/data.mjs';
import { createStore } from './world/store.mjs';
import { knowledgeSource, linkDevice } from './world/reading-links.mjs';
import { ontologyMatches } from './hci-links.mjs';

export function ontologyQueries(library) {
  const knowledge = knowledgeSource(library);
  // Keep the existing three-resource grant. In a reader-owned project the
  // same fixed queries can use its separately authorized reading root.
  const agent = library.agent ?? library.forSource?.('reader');
  const root = 'knowledge';
  const reader = 'agent';

  const CORE_REL = 'Core-Ontology/dist/ontology_unified.sqlite';
  const LIBRARY_REL = 'worldOS/library/library.sqlite';
  const READER_REL = 'learningOS/personal/weread/阅读站.sqlite';

  function coreFile(r = root) {
    return join(r, CORE_REL);
  }

  function libraryFile(r = reader) {
    return join(r, LIBRARY_REL);
  }

  function readerFile(r = reader) {
    return join(r, READER_REL);
  }

  function database(file, run) {
    if (file === coreFile(root)) {
      return run(knowledge.database(CORE_REL));
    }
    if (file === libraryFile(reader)) {
      if (!agent) {
        throw new Error('未授权资讯标注库');
      }
      return run(agent.database(LIBRARY_REL));
    }
    if (file === readerFile(reader)) {
      if (!agent) {
        throw new Error('未授权资讯标注库');
      }
      return run(agent.book());
    }
    throw new Error('无法访问指定的数据库文件');
  }

  function json(file) {
    const normalized = String(file).replace(/\\/g, '/');
    const rootPrefix = `${root}/`;
    const readerPrefix = `${reader}/`;
    let data;
    if (normalized.startsWith(rootPrefix)) {
      const rel = normalized.slice(rootPrefix.length);
      data = knowledge.json(rel, 64 * 1024 * 1024);
    } else if (normalized.startsWith(readerPrefix)) {
      if (!agent) {
        throw new Error('未授权资讯标注库');
      }
      const rel = normalized.slice(readerPrefix.length);
      if (rel !== 'worldOS/ontology-gaps/keys.json') throw new Error('未授权的标注资料');
      data = agent.json(rel, 64 * 1024 * 1024);
    } else {
      throw new Error('无法读取未知路径的 JSON 文件');
    }
    if (data === null || data === undefined) {
      throw new Error('JSON 资料读取失败');
    }
    return data;
  }

  function snapshot(build) {
    let initialized = false;
    let cached;
    return (r, files, refresh = false) => {
      if (!initialized || refresh) {
        cached = build(r);
        initialized = true;
      }
      return cached;
    };
  }

  // Concept and activity lookups use this batch's knowledge snapshot without
  // recursively querying HCI for all other papers in the research report.
  let worldData;
  const data = () => worldData ??= createData(createStore(knowledge));
  const world = () => data().world('');
  const research = () => data().research('');

  const parse = (value, fallback) => {
    try {
      return JSON.parse(value) ?? fallback
    } catch {
      return fallback
    }
  }
  const param = (value, max = 256) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const offset = (n) => (Number.isSafeInteger(n) && n > 0 ? Math.min(n, 1000000) : 0)

  function optional(warnings, label, load, fallback) {
    try {
      return load()
    } catch {
      warnings.push(label === '资讯标注' && !agent ? '本项目未授权资讯标注库，仍可浏览本体目录。' : label + '暂时无法读取，请检查本地资料后刷新。')
      return fallback
    }
  }
  // Generated files can be replaced atomically. Keep only one generation per loader.

  const refKey = (ns, id) => ns + ':' + id
  const nameRef = (row) => ({
    namespace: row.namespace,
    id: row.id,
    name: row.zh || row.label || row.id,
  })

  const { structure, loadStructures, layoutFiles } = (() => {
    const layouts = { tech: 'Tech-Ontology', org: 'Org-Ontology', policy: 'Policy-Ontology' }
    const layoutFiles = (root) =>
      Object.values(layouts).map((dir) => join(root, dir, 'catalog/data/catalog.json'))
    const modules = {
      loop: '调节环路',
      needs: '需求',
      need_subclasses: '细分需求',
      emotions: '情绪',
      imbalances: '失衡',
      regulations: '调节策略',
      capabilities: '能力',
      states: '状态',
      life_tasks: '发展任务',
      transitions: '人生转变',
      individual: '个体差异',
      who: '人群与角色',
    }
    const technology = [
      ['L1 · 定义', '技术路线要实现什么能力，受哪些资源和瓶颈限制？'],
      ['L2 · 观测', '在什么条件下，用什么协议测量？'],
      ['L3 · 比较', '与基线相比发生了什么变化？'],
      ['L4 · 接入', '还缺哪些场景条件，怎样关联其他本体？'],
    ]

    // The graph describes schema relationships. Its arrows do not represent observed events.
    function loadStructures(root, nodes, human, warnings) {
      const layoutsByName = new Map()
      for (const [ns, dir] of Object.entries(layouts)) {
        const model = optional(
          warnings,
          dir + ' 结构',
          () => json(join(root, dir, 'catalog/data/catalog.json')),
          null,
        )
        if (!model) continue
        const layers =
          ns === 'tech'
            ? technology.map(([name, question], i) => ({
                name,
                question,
                nodes: model.graph.nodes.filter((n) => n.layer === 'L' + (i + 1)).map((n) => n.id),
              }))
            : model.topology.layers
        const edges =
          ns === 'tech'
            ? model.graph.edges.map((e) => ({ from: e.source, to: e.target, relation: e.label }))
            : model.topology.edges
        layoutsByName.set(ns, { layers, edges })
      }
      const layers = [],
        edges = []
      for (const [k, items] of Object.entries(human?.structure || {})) {
        const ids = []
        for (const item of items) {
          const node = nodes.get(refKey('human', item.id))
          if (!node) continue
          if (!node.definition) node.definition = item.def || item.intro || item.question || ''
          ids.push(item.id)
          if (item.stage) edges.push({ from: item.id, to: item.stage, relation: '对应环节' })
          if (item.parent) edges.push({ from: item.id, to: item.parent, relation: '上级需求' })
        }
        if (ids.length) layers.push({ name: modules[k] || k, nodes: ids })
      }
      if (layers.length) layoutsByName.set('human', { layers, edges })
      return layoutsByName
    }
    function structure(store, ns) {
      const model = store.structures.get(ns)
      if (!model) return null
      const lookup = (id) => store.nodes.get(refKey(ns, id))
      const layers = model.layers.map((l) => ({
        name: l.name,
        question: l.question,
        nodes: l.nodes
          .map(lookup)
          .filter(Boolean)
          .map((n) => ({ id: n.id, name: n.name, definition: n.definition })),
      }))
      const edges = model.edges.filter((e) => lookup(e.from) && lookup(e.to))
      return { layers, edges }
    }

    return { structure, loadStructures, layoutFiles };
  })();

  const { catalog, graph, index, resolveNode, nodeIds, nodeInfo } = (() => {
    const humanFile = (root) => join(root, 'human-ontology/catalog/data/catalog.json')
    const labelsFile = (root) => join(root, 'Core-Ontology/i18n/bilingual_labels.json')
    const registryFile = (root) => join(root, 'Core-Ontology/registry.json')
    const fields = [
      'definition',
      'definition_zh',
      'universe_note',
      'summary',
      'statement',
      'text',
      'rationale',
      'scope',
      'description',
      'meaning',
      'note',
    ]
    const brief = (node) => ({ namespace: node.namespace, id: node.id, name: node.name })
    const key = (node) => refKey(node.namespace, node.id)
    function connect(index, from, to, relation, reason) {
      if (!index.has(from)) index.set(from, [])
      index.get(from).push({ to, relation, reason })
    }

    // Only the exact historical dimension/change aliases approved by
    // newAgentOS/analyst/scripts/ontology_snapshot.py, never a fuzzy prefix match.
    const legacy = new Map()
    for (const [group, words] of Object.entries({
      dimension:
        'feasibility performance reliability controllability scalability economics integration ecosystem diffusion',
      change:
        'CapabilityBreakthrough FrontierShift BottleneckRelief BottleneckMigration DependencyUnlock Convergence Substitution Commoditization Diffusion Stall',
    }))
      for (const word of words.split(' ')) legacy.set('tech.' + group + '.' + word, 'doc.' + group + '.' + word)

    const load = snapshot((root) =>
      database(coreFile(root), (db) => {
        const warnings = []
        const human = optional(warnings, '人本体正文', () => json(humanFile(root)), {})
        const i18n = optional(warnings, '字段说明', () => json(labelsFile(root)), {})
        const registry = optional(warnings, '本体注册表', () => json(registryFile(root)), {})
        const nodes = new Map(),
          relations = new Map(),
          aliases = new Map()
        const categories = new Map(
          (registry.ontologies || []).map((o) => [
            o.id,
            { id: o.id, name: o.zh, scope: o.scope_summary, layer: o.layer, count: 0 },
          ]),
        )
        for (const row of db
          .prepare(
            'SELECT n.*,i.zh,i.en FROM ontology_nodes n LEFT JOIN node_i18n i USING(namespace,id) ORDER BY n.namespace,n.kind,n.id',
          )
          .iterate()) {
          const raw = parse(row.payload_json, {})
          const data =
            row.namespace === 'human' && row.kind === 'concept' ? { ...raw, ...human.content?.[row.id] } : raw
          const definition =
            fields
              .map((f) => data[f])
              .find((v) => typeof v === 'string' && v.trim())
              ?.trim() || ''
          const aliases = data.aliases || data.metadata?.aliases
          const node = {
            ...nameRef(row),
            en: row.en,
            kind: row.kind,
            definition,
            status: row.status,
            source: row.source_file,
            aliases: Array.isArray(aliases)
              ? aliases.map((a) => (typeof a === 'string' ? a : a?.label)).filter(Boolean)
              : [],
            data,
          }
          nodes.set(key(node), node)
          if (!categories.has(node.namespace))
            categories.set(node.namespace, { id: node.namespace, name: node.namespace, count: 0 })
          categories.get(node.namespace).count++
        }
        for (const [old, id] of legacy)
          if (!nodes.has(refKey('tech', old)) && nodes.has(refKey('tech', id)))
            aliases.set(refKey('tech', old), id)
        for (const p of db.prepare('SELECT * FROM node_parents').all()) {
          const a = refKey(p.namespace, p.id),
            b = refKey(p.parent_namespace, p.parent_id)
          connect(relations, a, b, '上级概念')
          connect(relations, b, a, '下级概念')
        }
        for (const p of db.prepare('SELECT * FROM node_redirects').all()) {
          const a = refKey(p.namespace, p.id),
            b = refKey(p.target_namespace, p.target_id)
          connect(relations, a, b, '当前归属')
          connect(relations, b, a, '历史归属')
        }
        for (const p of db.prepare('SELECT * FROM combination_links').all()) {
          const a = refKey(p.namespace, p.combination_id),
            b = refKey(p.target_namespace, p.target_id)
          connect(relations, a, b, '组合成分', p.axis)
          connect(relations, b, a, '参与组合', p.axis)
        }
        const structures = loadStructures(root, nodes, human, warnings)
        for (const [ns, model] of structures)
          for (const edge of model.edges) {
            connect(
              relations,
              refKey(ns, edge.from),
              refKey(ns, edge.to),
              '结构指向 · ' + edge.relation,
              edge.note,
            )
            connect(
              relations,
              refKey(ns, edge.to),
              refKey(ns, edge.from),
              '结构来自 · ' + edge.relation,
              edge.note,
            )
          }
        const bridges = db.prepare('SELECT * FROM cross_bridges').all()
        for (const b of bridges) {
          connect(relations, b.from_ref, b.to_ref, '指向 · ' + b.relation, b.rationale)
          connect(relations, b.to_ref, b.from_ref, '来自 · ' + b.relation, b.rationale)
        }
        const indicators = new Map(
          db
            .prepare("SELECT id, summary FROM world_state_records WHERE bucket='indicators'")
            .all()
            .map((r) => [r.id, r.summary]),
        )
        const groups = [...categories.values()].filter((c) => c.count)
        const labelMap = i18n.fields || {}
        return {
          warnings,
          nodes,
          structures,
          indicators,
          relations,
          bridges,
          aliases,
          groups,
          updated: i18n.updated_at || registry.updated_at,
          labelMap,
        }
      }),
    )

    function index(root, refresh = false) {
      try {
        return load(
          root,
          [coreFile(root), humanFile(root), labelsFile(root), registryFile(root), ...layoutFiles(root)],
          refresh === true,
        )
      } catch {
        throw new Error(
          '无法读取本体目录。请检查 HCI 知识库的 Core-Ontology/dist/ontology_unified.sqlite 或 检查本体项目主文件夹。',
        )
      }
    }
    function resolveNode(store, ns, id) {
      return store.nodes.get(refKey(ns, store.aliases.get(refKey(ns, id)) || id))
    }
    function nodeIds(store, node) {
      return [
        node.id,
        ...[...store.aliases]
          .filter(([, to]) => node.namespace === 'tech' && to === node.id)
          .map(([old]) => old.slice(5)),
      ]
    }
    // Collapse legacy tags before counting. A source can carry both an old
    // and a current tag for one statement during an ontology migration.
    const usageByIndex = new WeakMap()
    function usage(store, reader, refresh) {
      if (!usageByIndex.has(store)) {
        usageByIndex.set(
          store,
          snapshot((base) =>
            database(libraryFile(base), (db) => {
              const pairs = [...store.aliases.entries()].map(([key, id]) => [key.slice('tech:'.length), id])
              const name = pairs.length
                ? "CASE WHEN view='tech' THEN CASE node_id " +
                  pairs.map(() => 'WHEN ? THEN ?').join(' ') +
                  ' ELSE node_id END ELSE node_id END'
                : 'node_id'
              return db
                .prepare(
                  'SELECT view,' +
                    name +
                    " AS node_id,count(DISTINCT statement_id) AS n FROM statement_tags WHERE result='matched' GROUP BY 1,2",
                )
                .all(...pairs.flat())
            }),
          ),
        )
      }
      return usageByIndex.get(store)(reader, [libraryFile(reader), libraryFile(reader) + '-wal'], refresh)
    }

    function catalog(root, reader, req) {
      const store = index(root, req?.refresh),
        warnings = [...store.warnings]
      const counts = new Map()
      let unresolved = 0
      const used = optional(warnings, '资讯标注', () => usage(store, reader, req?.refresh === true), null)
      for (const r of used || []) {
        const n = resolveNode(store, r.view, r.node_id)
        if (n) counts.set(key(n), (counts.get(key(n)) || 0) + r.n)
        else unresolved++
      }
      let matchesHci
      try {
        matchesHci = ontologyMatches(library).byNode
      } catch {
        if (req?.hci) warnings.push('HCI 图谱不可用，请检查本地数据或取消筛选。')
      }
      const groupCounts = new Map()
      if (req?.hci && matchesHci) {
        for (const { namespace } of matchesHci.values())
          groupCounts.set(namespace, (groupCounts.get(namespace) ?? 0) + 1)
      }
      const query = param(req?.q, 120).toLowerCase(),
        ns = param(req?.namespace),
        kind = param(req?.kind)
      const matches = [...store.nodes.values()].filter(
        (n) =>
          (!ns || n.namespace === ns) &&
          (!req?.used || counts.has(key(n))) &&
          (!req?.hci || matchesHci?.has(key(n))) &&
          (!query || [n.name, n.en, n.id, ...n.aliases, n.definition].join(' ').toLowerCase().includes(query)),
      )
      const kinds = new Map()
      for (const n of matches) kinds.set(n.kind, (kinds.get(n.kind) || 0) + 1)
      const list = matches.filter((n) => !kind || n.kind === kind)
      const rank = (n) =>
        query && [n.name, n.id, n.en].some((v) => v?.toLowerCase() === query)
          ? 2
          : query && n.name.toLowerCase().includes(query)
            ? 1
            : 0
      list.sort(
        (a, b) =>
          rank(b) - rank(a) ||
          (counts.get(key(b)) || 0) - (counts.get(key(a)) || 0) ||
          (store.relations.get(key(b))?.length || 0) - (store.relations.get(key(a))?.length || 0),
      )
      const start = offset(req?.start)
      return {
        groups: req?.hci
          ? store.groups.map((group) => ({ ...group, count: groupCounts.get(group.id) ?? 0 }))
          : store.groups,
        hci: matchesHci?.size ?? null,
        warnings,
        updated: store.updated,
        all: req?.hci ? (matchesHci?.size ?? 0) : store.nodes.size,
        total: list.length,
        used: used ? counts.size : null,
        unresolved,
        kinds: [...kinds],
        bridges: store.bridges.length,
        items: list
          .slice(start, start + 32)
          .map((n) => ({
            ...brief(n),
            kind: n.kind,
            en: n.en,
            definition: n.definition.slice(0, 210),
            usage: counts.get(key(n)) || 0,
            hci: matchesHci?.get(key(n))?.n,
            links: store.relations.get(key(n))?.length || 0,
          })),
      }
    }

    function nodeInfo(root, ns, id) {
      const store = index(root)
      const node = resolveNode(store, param(ns), param(id))
      if (!node) return null
      const related = [],
        indicators = new Set(node.data.ws_indicator_ids || [])
      for (const r of store.relations.get(key(node)) || []) {
        const target = store.nodes.get(r.to)
        if (target) related.push({ ...brief(target), relation: r.relation, reason: r.reason })
        if (r.to.startsWith('ws:')) indicators.add(r.to.slice(3))
      }
      // Include explicit references in the record, but never infer links from overlapping names.
      const seen = new Set([key(node), ...related.map(key)])
      const inspect = (v, field) => {
        if (Array.isArray(v)) {
          for (const part of v) inspect(part, field)
          return
        }
        if (v && typeof v === 'object') {
          if (v.namespace && v.id) inspect(refKey(v.namespace, v.id), field)
          else for (const [k, part] of Object.entries(v)) inspect(part, k)
          return
        }
        if (typeof v !== 'string' || v.length > 160) return
        const ref = store.nodes.get(v) || store.nodes.get(refKey(node.namespace, v))
        if (!ref || seen.has(key(ref))) return
        seen.add(key(ref))
        related.push({ ...brief(ref), relation: '记录引用', reason: store.labelMap[field]?.zh || field })
      }
      inspect(node.data, '')
      const skip = new Set([
        'id',
        'type',
        'kind',
        'zh',
        'en',
        'name',
        'title',
        'status',
        'aliases',
        'schema_version',
        'upstream_version',
      ])
      const attributes = Object.entries(node.data)
        .filter(
          ([k, v]) =>
            !skip.has(k) &&
            v != null &&
            v !== '' &&
            v !== node.definition &&
            !(Array.isArray(v) && !v.length) &&
            !(typeof v === 'string' && v.trim() === node.definition),
        )
        .map(([k, v]) => [store.labelMap[k]?.zh || k, v])
      const { data, ...info } = node
      return {
        ...info,
        related,
        indicators: [...indicators],
        attributes,
        historical: nodeIds(store, node).slice(1),
      }
    }

    function graph(root, namespace, filter, q, start) {
      const store = index(root),
        ns = param(namespace),
        to = param(filter),
        query = param(q, 120).toLowerCase()
      const pairs = new Map(),
        edges = []
      const endpoint = (r) => {
        const n = store.nodes.get(r)
        if (n) return brief(n)
        const [namespace, id] = r.split(':')
        return { namespace, id, name: store.indicators.get(id) || id, missing: true }
      }
      for (const b of store.bridges) {
        let a = endpoint(b.from_ref),
          z = endpoint(b.to_ref)
        if (ns && a.namespace !== ns && z.namespace !== ns) continue
        if (query && ![a.name, a.id, z.name, z.id, b.rationale].join(' ').toLowerCase().includes(query)) continue
        const other = ns === z.namespace ? a.namespace : z.namespace
        pairs.set(other, (pairs.get(other) || 0) + 1)
        if (!to || other === to) edges.push({ from: a, to: z, reason: b.rationale, relation: b.relation })
      }
      return { pairs: [...pairs], edges: edges.slice(offset(start), offset(start) + 24), total: edges.length }
    }

    return { catalog, graph, index, resolveNode, nodeIds, nodeInfo };
  })();

  const { activity, gaps, articleTags } = (() => {
    const reading = ' JOIN readings r ON s.run=r.run AND s.record_id=r.record_id '
    const tag = " JOIN statement_tags t ON t.statement_id=s.id AND t.result='matched' "

    // The reading station and the extraction ledger can be rebuilt at different times.
    // Both path and digest must agree, even if the URL or record title is unchanged.
    function articleTags(root, reader, id) {
      if (!validId(id)) return []
      const files = database(readerFile(reader), (db) =>
        db
          .prepare(
            'SELECT f.path,f.sha256 FROM source s JOIN source_file f USING(path) JOIN item i ON i.id=s.id ' +
            'WHERE s.id=? AND length(f.sha256)=64 AND ' + visible,
          )
          .all(id).filter(f => f.path && /^[0-9a-f]{64}$/i.test(f.sha256)),
      )
      if (!files.length) return []
      const tags = database(libraryFile(reader), (db) => {
        const find = db.prepare(
          'SELECT DISTINCT t.view,t.node_id FROM readings r JOIN statements s USING(run,record_id)' +
            tag +
            ' WHERE r.raw_path=? AND r.file_sha256=? AND t.node_id IS NOT NULL',
        )
        return files.flatMap((f) => find.all(f.path, f.sha256))
      })
      if (!tags.length) return []
      const store = index(root),
        found = new Map()
      for (const t of tags) {
        const n = resolveNode(store, t.view, t.node_id)
        if (n) found.set(refKey(n.namespace, n.id), { namespace: n.namespace, id: n.id, name: n.name })
      }
      return [...found.values()]
    }

    function reverseLinks(reader, items) {
      return database(readerFile(reader), (db) => {
        const lookup =
          db.prepare(`SELECT DISTINCT i.id,i.title,i.kind FROM source s JOIN source_file f USING(path)
          JOIN item i ON i.id=s.id WHERE s.path=? AND f.sha256=? AND length(f.sha256)=64 AND ${visible}
          ORDER BY i.day DESC,i.id LIMIT 8`)
        const byFile = new Map()
        return items.map((row) => {
          const key = row.path + '|' + row.sha
          if (!byFile.has(key)) {
            const links = row.path && /^[0-9a-f]{64}$/i.test(row.sha)
              ? lookup.all(row.path, row.sha).filter(link => validId(link.id))
              : []
            byFile.set(key, links)
          }
          return byFile.get(key)
        })
      })
    }

    // Cache only ordered statement IDs and their dates. Month changes and paging
    // reuse the match set; full text and source links remain page-sized reads.
    const matchCache = snapshot(() => new Map())
    function matchingStatements(reader, db, condition, params) {
      const file = libraryFile(reader)
      const recent = matchCache(reader, [file, file + '-wal'])
      const key = JSON.stringify([condition, params])
      if (recent.has(key)) {
        const hit = recent.get(key)
        recent.delete(key)
        recent.set(key, hit)
        return hit
      }
      const ids = [],
        months = new Map()
      const matches = db.prepare(
        'SELECT DISTINCT s.id,r.date FROM statements s ' +
          tag +
          reading +
          ' WHERE ' +
          condition +
          ' ORDER BY r.date DESC,s.id',
      )
      for (const row of matches.iterate(...params)) {
        const month = row.date?.slice(0, 7) || ''
        if (!months.has(month)) months.set(month, [])
        months.get(month).push(row.id)
        ids.push(row.id)
      }
      const result = {
        ids,
        months,
        histogram: Array.from(months, ([month, list]) => ({ month, n: list.length })),
      }
      if (recent.size >= 8) recent.delete(recent.keys().next().value)
      recent.set(key, result)
      return result
    }

    function activity(root, reader, req) {
      const store = index(root),
        warnings = []
      const ns = param(req?.namespace),
        id = param(req?.id),
        q = param(req?.q, 100),
        month = param(req?.month, 7)
      const node = id && resolveNode(store, ns, id)
      if (id && !node) throw new Error('未找到这个概念，请返回目录重新选择。')
      const params = []
      const topic = param(req?.domain),
        eventId = param(req?.event)
      let anchors
      if (topic || eventId) {
        const d = world(root).dashboard
        const domain = d.domains.find((d) => d.id === topic)
        anchors = eventId
          ? d.events.find((e) => e.id === eventId)?.refs
          : domain && [...domain.refs, ...domain.technologies]
        if (!anchors) throw new Error('未找到关联对象')
      }
      let condition = 't.node_id IS NOT NULL'
      if (anchors) {
        const keys = anchors.flatMap((n) => nodeIds(store, n).map((id) => [n.namespace, id]))
        condition +=
          " AND (t.view,t.node_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))"
        params.push(JSON.stringify(keys))
      }
      if (ns) {
        condition += ' AND t.view=?'
        params.push(ns)
      }
      if (node) {
        condition += ' AND t.node_id IN (SELECT value FROM json_each(?))'
        params.push(JSON.stringify(nodeIds(store, node)))
      }
      if (q) {
        condition += " AND instr(lower(coalesce(s.statement,'')||' '||coalesce(r.title,'')),lower(?))>0"
        params.push(q)
      }
      if (req?.current === true) condition += ' AND s.current=1'
      const data = database(libraryFile(reader), (db) => {
        const { ids, months, histogram } = matchingStatements(reader, db, condition, params)
        const selected = month ? months.get(month) || [] : ids
        const total = selected.length
        const details = db.prepare(
          `SELECT s.id,s.statement AS text,s.current,s.evidence,s.epistemic_status AS status,
          r.date,r.title,r.raw_path AS path,r.file_sha256 AS sha,r.url,r.run_date AS extracted,r.ontology_version AS version
          FROM statements s` +
            reading +
            ' WHERE s.id=?',
        )
        const start = offset(req?.start)
        const items = selected.slice(start, start + (anchors ? 5 : 16)).map((id) => details.get(id))
        const lookup = db.prepare(
          "SELECT view,node_id FROM statement_tags WHERE result='matched' AND statement_id=?",
        )
        for (const row of items) {
          const refs = new Map()
          for (const t of lookup.all(row.id)) {
            const n = resolveNode(store, t.view, t.node_id)
            if (n && (!anchors || anchors.some((a) => a.id === n.id && a.namespace === n.namespace)))
              refs.set(refKey(n.namespace, n.id), { namespace: n.namespace, id: n.id, name: n.name })
          }
          row.refs = [...refs.values()]
        }
        return { items, total, histogram }
      })
      const links = optional(warnings, '阅读站关联', () => reverseLinks(reader, data.items), [])
      return {
        ...data,
        warnings,
        items: data.items.map(({ path, sha, evidence, ...row }, i) => ({
          ...row,
          links: links[i] || [],
          quotes: parse(evidence, [])
            .map((v) => v?.quote)
            .filter((v) => typeof v === 'string'),
        })),
      }
    }

    function gaps(root, reader) {
      const store = index(root)
      const items = json(join(reader, 'worldOS/ontology-gaps/keys.json'))
      return Object.entries(items)
        .map(([id, g]) => ({
          id,
          namespace: g.view,
          name: g.name,
          definition: g.definition,
          status: g.status,
          date: g.created_at?.slice(0, 10),
          refs: (g.neighbors || [])
            .map((n) => resolveNode(store, g.view, n))
            .filter(Boolean)
            .map((n) => ({ namespace: n.namespace, id: n.id, name: n.name })),
        }))
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    }

    return { activity, gaps, articleTags };
  })();

  const { hardware } = (() => {
    function hardware(root, req) {
      const slug = param(req?.slug),
        query = param(req?.q, 100),
        node = param(req?.node)
      return database(coreFile(root), (db) => {
        if (!slug) {
          const items = db
            .prepare(
              `SELECT f.slug,f.hardware_id AS id,f.category,f.form,f.scope,count(DISTINCT p.slot_id) AS count
            FROM hardware_forms f JOIN hardware_parts p USING(slug)
            WHERE (?='' OR f.hardware_id=? OR f.slug IN (SELECT slug FROM hardware_discovery WHERE component_id=?))
              AND (?='' OR instr(lower(f.form||' '||f.category||' '||f.slug),lower(?))>0 OR f.slug IN
                  (SELECT slug FROM hardware_parts WHERE instr(lower(part_name||' '||role),lower(?))>0))
            GROUP BY f.slug ORDER BY f.source_kind='new_hci' DESC,f.category,f.form`,
            )
            .all(node, node, node, query, query, query)
          return { items: items.slice(offset(req?.start), offset(req?.start) + 36), total: items.length }
        }
        const row = db.prepare('SELECT * FROM hardware_forms WHERE slug=?').get(slug)
        if (!row) return null
        const parts = db.prepare('SELECT * FROM hardware_parts WHERE slug=? ORDER BY position').all(slug)
        const components = db.prepare(`SELECT t.component_id AS id,i.zh AS name FROM hardware_part_types t
          JOIN node_i18n i ON i.namespace='tech' AND i.id=t.component_id WHERE slot_id=? ORDER BY is_primary DESC`)
        const sources = db.prepare('SELECT title,url,locator FROM hardware_sources WHERE slot_id=?')
        const issues = db.prepare('SELECT prompt,action,file_stem FROM hardware_pain_links WHERE slot_id=?')
        const papers = db.prepare('SELECT file_stem,relation,note FROM hardware_examples WHERE slot_id=?')
        return {
          slug,
          id: row.hardware_id,
          form: row.form,
          category: row.category,
          flow: parse(row.flow_json, null),
          parts: parts.map((p) => ({
            id: p.slot_id,
            name: p.part_name,
            group: p.part_group,
            optional: !!p.optional,
            role: p.role,
            question: p.question,
            tradeoff: p.tradeoff,
            note: p.note,
            variant: p.variant,
            components: components.all(p.slot_id),
            sources: sources.all(p.slot_id),
            issues: issues.all(p.slot_id),
            papers: papers.all(p.slot_id),
          })),
        }
      })
    }

    return { hardware };
  })();

  const { concept } = (() => {
    function concept(root, ns, id) {
      const node = nodeInfo(root, ns, id)
      if (!node) return null
      const warnings = []
      const same = (ref) => refKey(ref.namespace, ref.id) === refKey(node.namespace, node.id)
      const dashboard = optional(warnings, '世界状态', () => world(root).dashboard, null)
      const domains =
        dashboard?.domains
          .filter((d) => d.refs.some(same) || d.technologies.some(same))
          .map((d) => ({ id: d.id, label: d.label })) || []
      const events =
        dashboard?.events
          .filter((e) => e.refs.some(same) || e.participants.some(same))
          .map((e) => ({
            id: e.id,
            name: e.name,
            day: e.start || e.end,
            domain: e.domains[0],
            participant: e.participants.some(same),
          })) || []
      const definitions =
        dashboard?.definitions
          .filter((o) => node.indicators.includes(o.id) || o.refs.some(same))
          .map(({ id, name }) => ({ id, name })) || []
      const series =
        dashboard?.series
          .filter((s) => s.refs.some(same) || node.indicators.includes(s.subject))
          .map((s) => ({
            id: s.id,
            name: s.name,
            label: s.label,
            test: s.conditions.join(' · '),
            domain: s.domains[0],
          })) || []
      const info = optional(warnings, '研究机会', () => research(root), null)
      const gap = node.namespace === 'tech' ? info?.gaps.find((g) => g.id === node.id) : null
      const criterion = node.namespace === 'convergence' ? info?.requirements.find((c) => c.id === node.id) : null
      const forms =
        node.namespace === 'tech' && /^(comp|hw)\./.test(node.id)
          ? optional(warnings, '硬件组成', () => hardware(root, { node: node.id }), null)
          : null
      return { ...node, domains, events, series, definitions, gap, criterion, forms, warnings }
    }

    return { concept };
  })();

  function safeCall(fn, problem) {
    if (!knowledge) return { problem: '未授权 HCI 知识库，请检查已关联的阅读项目。' };
    try {
      return { data: fn() };
    } catch {
      return { problem };
    }
  }

  function safeAgentCall(fn, problem) {
    if (!agent) {
      return { problem: '未授权资讯标注库' };
    }
    return safeCall(fn, problem);
  }

  return {
    'columnOntology.catalog': (req) =>
      safeCall(() => catalog(root, reader, req), '本体目录暂时无法读取，请检查本体项目主文件夹后刷新。'),
    'columnOntology.structure': (ns) =>
      safeCall(() => structure(index(root), ns), '本体结构暂时无法读取，请检查本体项目主文件夹后刷新。'),
    'columnOntology.graph': (...args) =>
      safeCall(() => graph(root, ...args), '本体图谱暂时无法读取，请检查本体项目主文件夹后刷新。'),
    'columnOntology.concept': (ns, id) =>
      safeCall(() => concept(root, ns, id), '概念详情暂时无法读取，请检查本体项目主文件夹后刷新。'),
    'columnOntology.hardware': (req) =>
      safeCall(() => {
        const result = hardware(root, req);
        return result?.parts ? linkDevice(library, knowledge, result) : result;
      }, '硬件本体数据暂时无法读取，请检查本体项目主文件夹后刷新。'),
    'columnOntology.activity': (req) =>
      safeAgentCall(() => activity(root, reader, req), '资讯标注动态暂时无法读取，请检查本地资料后刷新。'),
    'columnOntology.gaps': () =>
      safeAgentCall(() => gaps(root, reader), '本体缺口分析暂时无法读取，请检查本地资料后刷新。'),
    'columnOntology.article': (id) =>
      safeAgentCall(() => articleTags(root, reader, id), '文章标注信息暂时无法读取，请检查本地资料后刷新。'),
  };
}
