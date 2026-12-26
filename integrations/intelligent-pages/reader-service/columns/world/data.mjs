// Adapted from IntelligentOS-APP/worldState/data/{world,research}.js (MIT).
// Store is scoped to the selected knowledge folder and the current read batch.
export function createData(store) {
  const { collection, database, json, nameRef, optional, param, refKey, rows, snapshot, join, offset, parse } = store
  const coreFile = (root) => join(root, 'Core-Ontology/dist/ontology_unified.sqlite')
  const paperFile = (root) => join(root, 'reports/v7-library/db/catalog.sqlite')
  const conceptSql =
    'SELECT n.namespace,n.id,n.label,i.zh FROM ontology_nodes n LEFT JOIN node_i18n i USING(namespace,id)'

  const base = (root) => join(root, 'World-State')
  const excluded = new Set(['rejected', 'retracted', 'example_only'])
  const forward = new Set(['intent', 'prediction'])
  const stages = { paper: '论文', demo: '演示', open_source: '开源', commercial: '商用', scaled: '规模化' }
  const kinds = {
    announcement: '公告',
    release: '发布',
    deployment: '部署上线',
    incident: '事故',
    standard_release: '标准发布',
    macro_period: '时期',
    experiment: '实验',
    take_effect: '生效',
    decision: '决定',
    adopt: '通过',
    publish: '公布',
    fine: '罚款',
    amend: '修订',
    repeal: '废止',
    investigation: '调查',
    ban: '禁令',
  }

  // The whole interval must have elapsed before a partial date is visible.
  const monthEnd = (date) => (/^\d{4}$/.test(date) ? date + '-12' : date?.slice(0, 7) || '')
  const monthStart = (date) => (/^\d{4}$/.test(date) ? date + '-01' : date?.slice(0, 7) || '')
  function publicDate(source) {
    const archive = source?.locator?.url?.match(/web\.archive\.org\/web\/(\d{4})(\d\d)(\d\d)/)
    return (
      source?.published_at || (archive ? archive.slice(1).join('-') : source?.retrieved_at?.slice(0, 10)) || ''
    )
  }
  function loadClaims(root) {
    const sources = new Map(),
      claims = new Map()
    rows(join(base(root), 'registry/sources.jsonl'), (s) =>
      sources.set(s.id, { title: s.title, url: s.locator?.url, date: publicDate(s) }),
    )
    collection(join(base(root), 'data/claims'), (c) => {
      const refs = [c.origin_source_ref || c.source_ref]
        .flat()
        .map((id) => sources.get(id))
        .filter(Boolean)
      const day = [...refs.map((s) => s.date), c.stated_at].filter(Boolean).sort().pop() || ''
      const about = c.about_time || {}
      claims.set(c.id, {
        id: c.id,
        day,
        about: about.occurred_at || about.valid_at || about.valid_time?.from,
        status: c.verification_status,
        kind: c.claim_kind,
        sources: refs,
        locator: c.locator,
        quote: c.excerpt,
        text: c.statement,
      })
    })
    return claims
  }

  function eventRow(e, claims) {
    const ws = e.extensions?.ws || {},
      range = e.occurred_within || e.valid_time
    const start = e.occurred_at || range?.from || ''
    const end = e.occurred_at || (e.valid_time ? start : range?.until)
    const facts = (e.evidence_refs || [])
      .map((id) => claims.get(id))
      .filter((c) => c?.day && !excluded.has(c.status))
    const first = (list) => list.map((c) => monthEnd(c.day)).sort()[0]
    const announced = first(facts.filter((c) => monthStart(c.about || start) > monthEnd(c.day)))
    const published = first(facts.filter((c) => !forward.has(c.kind)))
    const kind = (e.event_kind?.value || e.event_kind?.id || e.event_kind || '').split('.').pop()
    return {
      id: e.id,
      name: e.name,
      start,
      end: end || '',
      until: e.valid_time?.until,
      period: !!e.valid_time,
      year: Number((start || end || '').slice(0, 4)),
      ready: e.valid_time ? monthStart(start) : monthEnd(end),
      published,
      announced,
      kind: kinds[kind] || kind || '事件',
      stage: stages[ws.stage],
      domains: ws.domains || [],
      claims: e.evidence_refs || [],
    }
  }

  const loadWorld = snapshot((root) => {
    const dir = base(root),
      warnings = []
    const { domains, years } = json(join(dir, 'domains.json'))
    const claims = optional(warnings, '原始证据', () => loadClaims(root), new Map())
    const events = [],
      participants = new Map()
    const add = (e) => {
      events.push(eventRow(e, claims))
      const orgs = (e.participants || []).filter((p) => p.ref_kind === 'entity' && p.ref?.namespace === 'org')
      if (orgs.length) participants.set(e.id, [...new Set(orgs.map((p) => refKey('org', p.ref.id)))])
    }
    optional(warnings, '事件记录', () => collection(join(dir, 'data/events'), add))
    optional(warnings, '时期记录', () => rows(join(dir, 'data/periods.jsonl'), add))
    events.sort((a, b) => (b.start || b.end).localeCompare(a.start || a.end) || a.id.localeCompare(b.id))
    const trends = optional(warnings, '指标序列', () => json(join(dir, 'reports/序列趋势.json')), {
      series: [],
    })
    const judgments = new Map()
    for (const domain of domains) {
      if (!/^[a-z0-9_]+$/.test(domain.id)) continue
      try {
        judgments.set(domain.id, json(join(dir, 'reports/判断层', domain.id + '.json')))
      } catch {
        /* only this domain is affected */
      }
    }
    if (judgments.size !== domains.length) warnings.push('部分领域缺少年鉴，事件和指标仍可独立查询。')
    const names = new Map(),
      links = new Map(),
      indicators = new Map(),
      technologies = new Map()
    optional(warnings, '本体关联', () =>
      database(coreFile(root), (db) => {
        for (const row of db.prepare(conceptSql).all()) names.set(refKey(row.namespace, row.id), nameRef(row))
        for (const row of db
          .prepare(
            "SELECT namespace,id,json_extract(payload_json,'$.domain') AS domain,json_extract(payload_json,'$.ws_indicator_ids') AS indicators FROM ontology_nodes WHERE kind IN ('Technology','Capability','MacroIndicatorConcept')",
          )
          .all()) {
          const node = names.get(refKey(row.namespace, row.id))
          if (row.domain) {
            if (!technologies.has(row.domain)) technologies.set(row.domain, [])
            technologies.get(row.domain).push(node)
          }
          for (const id of JSON.parse(row.indicators || '[]')) {
            if (!indicators.has(id)) indicators.set(id, [])
            indicators.get(id).push(node)
          }
        }
        for (const row of db.prepare('SELECT * FROM event_ontology_links').all()) {
          const node = names.get(refKey(row.namespace, row.node_id))
          if (!node) continue
          if (!links.has(row.event_id)) links.set(row.event_id, [])
          links.get(row.event_id).push(node)
        }
      }),
    )
    // Some ontology bridges terminate in defined indicators that have no
    // published series yet. Keep those definitions independently addressable.
    const definitions = []
    optional(warnings, '指标定义', () =>
      rows(join(dir, 'data/indicators.jsonl'), (o) => {
        if (o.is_synthetic) return
        const refs = new Map()
        for (const n of [
          ...(o.external_refs || []),
          ...(o.territory_refs || []),
          o.population_frame_ref,
          ...(indicators.get(o.id) || []),
        ]) {
          if (!n) continue
          const key = refKey(n.namespace, n.id)
          if (names.has(key)) refs.set(key, names.get(key))
        }
        definitions.push({
          id: o.id,
          name: o.name,
          unit: o.unit,
          definition: o.definition,
          measurement: o.measurement_definition,
          source: o.series_ref,
          population: o.population,
          territory: o.territory,
          refs: [...refs.values()],
        })
      }),
    )
    const dashboard = {
      definitions,
      warnings,
      years,
      updated: trends.generated_at,
      claimCount: claims.size,
      domains: domains.map((d) => ({
        id: d.id,
        label: d.label,
        english: d.label_en,
        group: d.group,
        scope: d.scope,
        technologies: technologies.get(d.id) || [],
        refs: Object.entries(d.l1_refs || {}).flatMap(([ns, ids]) =>
          ids.map((id) => names.get(refKey(ns, id))).filter(Boolean),
        ),
        years: (judgments.get(d.id)?.years || []).map((y) => ({ year: y.year, sentence: y.sentence })),
      })),
      events: events.map((e) => ({
        ...e,
        refs: links.get(e.id) || [],
        participants: (participants.get(e.id) || []).map((id) => names.get(id)).filter(Boolean),
      })),
      series: trends.series.map((t) => ({
        id: t.series_id,
        subject: t.subject_id,
        metric: t.metric_id,
        protocol: t.protocol_id,
        name: t.subject_name,
        label: t.metric_name,
        conditions: t.conditions,
        kind: t.kind,
        unit: t.unit,
        domains: t.domains,
        reading: t.reading,
        caveat: t.caveat,
        segments: t.segments,
        statement: t.statement,
        reasons: t.not_qualified_because || [],
        direction: t.direction,
        points: t.points.map((p) => ({
          year: p.year,
          value: p.value,
          claim: p.claim_ref,
          day: claims.get(p.claim_ref)?.day,
        })),
        refs: [
          ...[...new Set([t.subject_id, t.metric_id, t.protocol_id])]
            .map((id) => names.get(refKey('tech', id)))
            .filter(Boolean),
          ...(indicators.get(t.subject_id) || []),
        ],
      })),
    }
    return { dashboard, judgments, claims }
  })
  function world(root, refresh) {
    const dir = base(root)
    try {
      return loadWorld(
        root,
        [
          join(dir, 'domains.json'),
          join(dir, 'reports/序列趋势.json'),
          join(dir, 'registry/sources.jsonl'),
          join(dir, 'data/events'),
          join(dir, 'data/claims'),
          join(dir, 'data/periods.jsonl'),
          join(dir, 'data/indicators.jsonl'),
          coreFile(root),
        ],
        refresh === true,
      )
    } catch {
      throw new Error('无法读取世界状态。请检查 HCI 知识库的 World-State 目录。')
    }
  }
  function domainData(root, id) {
    const d = world(root).judgments.get(param(id))
    if (!d) return null
    return {
      note: d.note,
      review: d.review?.verdict,
      date: d.review?.date,
      years: d.years,
      periods: d.periods,
      status: d.current_status,
      limitations: d.limitations,
      pairs: d.announce_to_deliver,
      observations: d.technical_observations,
    }
  }
  function evidence(root, ids, at) {
    if (!Array.isArray(ids)) return []
    const { claims } = world(root)
    const month = param(at, 7)
    return [...new Set(ids.slice(0, 60))]
      .map((id) => claims.get(id))
      .filter((c) => c && (!month || (c.day && monthEnd(c.day) <= month && !excluded.has(c.status))))
  }
  function updates(root) {
    const entries = json(join(base(root), 'reports/更新记录.json')).entries
    return entries.map((e) => ({ date: e.date, title: e.title, summary: e.summary, refs: e.refs }))
  }

  const criteriaFile = (root) => join(root, 'Convergence-Ontology/records/_criterion_flip_report.json')
  const report = (root) => join(root, 'Convergence-Ontology/records/_research_updates.json')
  const candidates = (root) => join(root, 'World-State/staging/p1/paper_candidates.jsonl')
  const selection = (root) => join(root, 'World-State/reports/阶段2-样例选择.json')

  function radar(root, warnings) {
    const chosen = optional(
      warnings,
      '语音论文选例',
      () => new Map(json(selection(root)).papers.map((p) => [p.paper_key, p])),
      new Map(),
    )
    const criteria = optional(
      warnings,
      '场景阈值',
      () =>
        database(coreFile(root), (db) =>
          db
            .prepare(
              "SELECT payload_json FROM ontology_nodes WHERE namespace='tech' AND kind='ScenarioRequirement'",
            )
            .all()
            .map((r) => JSON.parse(r.payload_json))
            .filter((r) => r.paper_keys?.length),
        ),
      [],
    )
    const list = []
    rows(candidates(root), (p) => {
      const match = chosen.get(p.paper_key)
      const thresholds = criteria
        .filter((c) => c.paper_keys.includes(p.paper_key))
        .flatMap((c) => [
          ...c.required_capabilities.flatMap((cap) =>
            cap.thresholds.map((t) => ({ ...t, cap: cap.capability_id })),
          ),
          ...(c.extensions?.ws?.reference_values || []).map((t) => ({
            ...t,
            cap: t.capability_id,
            reference: true,
          })),
        ])
      list.push({
        key: p.paper_key,
        title: p.title,
        year: p.year,
        doi: p.doi,
        condition: p.condition_status,
        text: match?.focus_zh || p.condition_zh,
        caveat: match?.caveat_zh || p.notes_zh,
        caps: p.capability_refs,
        quotes: p.evidence,
        protocols: match?.protocols,
        thresholds,
      })
    })
    return list.sort((a, b) => Number(!!b.protocols) - Number(!!a.protocols) || b.year - a.year)
  }

  const readResearch = snapshot((root) => {
    const warnings = []
    const d = optional(warnings, '论文与技术观测', () => json(report(root)), null)
    const speech = optional(warnings, '语音可重提雷达', () => radar(root, warnings), [])
    if (!d && !speech.length) throw new Error('找不到研究资料，请检查 Convergence-Ontology 和 World-State。')
    const series = (d?.series || []).map((s) => {
      const observed = new Map()
      return {
        id: s.series_id,
        cap: s.cap,
        protocol: s.protocol,
        metric: s.metric,
        name: s.name,
        test: s.protocol_name,
        unit: s.unit,
        metricName: s.metric_name,
        bound: s.bound,
        domains: s.domains,
        notices: s.notices,
        history: s.history.map((h) => {
          for (const e of h.evidence) observed.set(e.id, e)
          const best = observed.get(h.best)
          return {
            day: h.day,
            first: h.first,
            claim: h.best,
            value: best?.value,
            label: best?.label,
            status: best?.status,
            scores: h.evidence.map((e) => ({ id: e.id, value: e.value, status: e.status })),
            refs: [...new Set([h.best, ...h.evidence.map((e) => e.id)])],
            observed: best?.observed_at,
          }
        }),
      }
    })
    const tests = optional(
      warnings,
      '判据口径',
      () => new Map(json(criteriaFile(root)).results.map((c) => [c.criterion_id, c])),
      new Map(),
    )
    const requirements = (d?.requirements || []).map((r) => ({
      threshold: tests.get(r.id)?.threshold,
      queries: tests.get(r.id)?.observations.map((o) => o.query),
      id: r.id,
      title: r.title,
      scope: r.scope,
      missing: r.missing,
      status: r.status,
      papers: r.papers,
      plan: r.plan,
      readings: r.readings.map((v) => ({
        scope: v.scope,
        value: v.value,
        claims: v.proof.map((e) => e.claim_id).filter(Boolean),
      })),
    }))
    const pilots = (d?.pilots || []).map((p) => ({
      id: p.id,
      title: p.title,
      scope: p.scope,
      cap: p.cap,
      protocol: p.protocol,
      facets: p.facets.map((f) => ({ name: f.name, note: f.note, claims: f.sources.map((s) => s.id) })),
      cases: p.cases.map((c) => ({
        title: c.title,
        year: c.year,
        doi: c.doi,
        text: c.text,
        refs: c.refs,
        name: c.name,
        action: c.action,
        why: c.why,
        test: c.test,
        stop: c.stop,
        cap: c.cap,
        protocol: c.protocol,
      })),
    }))
    return {
      warnings,
      speech,
      series,
      requirements,
      pilots,
      asOf: d?.as_of,
      scope: d?.scope,
      gaps: d?.gaps || [],
      changes: d?.changes || [],
      summary: d?.summary,
      month: d?.monthly,
      context: (d?.context || []).map((c) => ({
        kind: c.kind,
        title: c.title,
        day: c.day,
        event: c.event_id,
        series: c.series_id,
        before: c.before?.value,
        after: c.after?.value,
        unit: c.unit,
        claims: c.sources.map((s) => s.id),
      })),
    }
  })
  function research(root, refresh) {
    return readResearch(
      root,
      [report(root), criteriaFile(root), selection(root), candidates(root), coreFile(root)],
      refresh === true,
    )
  }

  // Match only explicit catalog relationships. A paper mentioning a concept is
  // distinct from one with a measured prerequisite or unfinished task.
  function papers(root, request) {
    const q = param(request?.q, 100),
      start = offset(request?.start)
    const cap = param(request?.cap),
      node = param(request?.node),
      ns = param(request?.namespace),
      criterion = param(request?.criterion)
    const kind = param(request?.kind)
    const values = []
    let sql
    if (node && ns) {
      sql = 'SELECT DISTINCT paper_id FROM ontology_links WHERE node_id=? AND ontology=?'
      values.push(node, ns)
      if (ns === 'tech') {
        sql += ' UNION SELECT paper_id FROM future_capability_links WHERE capability_id=?'
        values.push(node)
      } else if (ns === 'convergence') {
        sql += " UNION SELECT paper_id FROM premise_links WHERE criterion_id=? AND status='linked'"
        values.push(node)
      }
    } else if (criterion) {
      sql =
        "SELECT paper_id,source_kind,source_index,premise_zh AS item,evidence_refs_json FROM premise_links WHERE criterion_id=? AND status='linked'"
      values.push(criterion)
    } else {
      sql = 'SELECT paper_id,source_kind,source_index,item,evidence_refs_json FROM paper_future_items'
      if (cap) {
        sql += ' JOIN future_capability_links USING(paper_id,source_kind,source_index) WHERE capability_id=?'
        values.push(cap)
      } else if (request?.searchAll === true && q) {
        // Search both mapped and unmapped items. Restrict by explicit links for a domain.
        const selected = Array.isArray(request.caps) ? request.caps.slice(0, 500).map((id) => param(id)) : null
        sql += ' WHERE 1=1'
        if (selected) {
          sql +=
            ' AND (paper_id,source_kind,source_index) IN (SELECT paper_id,source_kind,source_index FROM future_capability_links WHERE capability_id IN (SELECT value FROM json_each(?)))'
          values.push(JSON.stringify(selected))
        }
      } else {
        // A bounded list of unmapped blockers already selected by the upstream report.
        const d = json(report(root))
        const items = d.unmapped.filter(
          (p) => !q || [p.title, p.text, p.doi].join(' ').toLowerCase().includes(q.toLowerCase()),
        )
        return {
          total: items.length,
          items: items
            .slice(start, start + 15)
            .map((p) => ({
              id: p.id.split('|')[0],
              title: p.title,
              year: p.year,
              doi: p.doi,
              text: p.text,
              kind: p.kind,
              refs: p.refs,
              index: p.index,
            })),
        }
      }
      if (['unimplemented_or_mocked', 'future_work'].includes(kind)) {
        sql += ' AND source_kind=?'
        values.push(kind)
      }
    }
    const plain = node && ns
    const filter = q
      ? " WHERE instr(lower(coalesce(p.title_zh,'')||' '||coalesce(p.title,'')||' '||coalesce(p.doi,'')" +
        (plain ? '' : "||' '||coalesce(x.item,'')") +
        '),lower(?))>0'
      : ''
    if (q) values.push(q)
    const from = ' FROM (' + sql + ') x JOIN papers p USING(paper_id)' + filter
    return database(paperFile(root), (db) => {
      const total = db.prepare('SELECT count(*) AS n' + from).get(...values).n
      const fields = plain
        ? 'p.core_takeaway AS text'
        : 'x.item AS text,x.source_kind AS kind,x.source_index AS idx,x.evidence_refs_json'
      const matches = db
        .prepare(
          "SELECT p.paper_id AS id,p.doi,p.year,coalesce(nullif(p.title_zh,''),p.title) AS title," +
            fields +
            from +
            ' ORDER BY p.year DESC,p.paper_id' +
            (plain ? '' : ',x.source_kind,x.source_index') +
            ' LIMIT 15 OFFSET ?',
        )
        .all(...values, start)
      const capabilities = request?.searchAll
        ? db.prepare(
            'SELECT capability_id FROM future_capability_links WHERE paper_id=? AND source_kind=? AND source_index=?',
          )
        : null
      return {
        total,
        items: matches.map(({ evidence_refs_json, idx, ...p }) => ({
          ...p,
          refs: parse(evidence_refs_json, []),
          index: idx,
          caps:
            capabilities && !plain
              ? capabilities.all(p.id, p.kind, idx).map((c) => c.capability_id)
              : undefined,
        })),
      }
    })
  }

  function paperEvidence(root, id) {
    const row = database(paperFile(root), (db) =>
      db.prepare('SELECT file_stem FROM papers WHERE paper_id=?').get(param(id)),
    )
    if (!row || !row.file_stem || /[/\\]/.test(row.file_stem)) return []
    let doc
    try {
      doc = json(join(root, 'reports/v7-library/records', row.file_stem + '.json'))
    } catch {
      return []
    }
    return (doc.evidence || []).map((e) => ({ id: e.id, locator: e.locator, quote: e.quote }))
  }
  return { world, domainData, evidence, updates, research, papers, paperEvidence, eventRow }
}
