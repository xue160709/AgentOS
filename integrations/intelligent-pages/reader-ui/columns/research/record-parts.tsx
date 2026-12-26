import type { Attributes } from '../../ui/client/types'
import { eventKindNames, Fold, stateName } from '../../ui/components/ResearchParts'
import { Save } from '../../ui/components/DeskTools'
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import { DecisionControls } from './decision-controls'
import { ParticipationPanel } from './participation'
import { EvidenceList } from './daily'

function References({ row }: { row: Attributes }) {
  if (!row.expected) return null
  return <details className="rp-references">
    <summary>已核对依据 {row.proofs.length} / {row.expected}</summary>
    {row.proofs.length < row.expected && <p className="rp-muted">其余依据缺少可核对的原件、版本或引文，未显示内容。</p>}
    <EvidenceList items={row.proofs}/>
  </details>
}

function Tracking({ trace }: { trace: Attributes }) {
  if (trace.outdated) return <p className="rp-muted">多日追踪与当前问题或原件版本不符，已隐藏旧图表。</p>
  return <section className="rp-panel">
    <h2>多日追踪</h2>
    <p>{trace.summary}</p>
    <div className="rp-scroll" tabIndex={0} role="region" aria-label="多日追踪表">
      <table><thead><tr><th scope="col">追踪项</th>
        {trace.days.map((day:string) => <th key={day} scope="col"><a href={'/today?day=' + day}>{day}</a></th>)}
      </tr></thead>
      <tbody>{trace.rows.map((row:Attributes,i:number) => <tr key={i}>
        <th scope="row">{row.name}</th>
        {row.cells.map((cell:Attributes | null,i:number) => <td key={i}>{cell ? <details>
          <summary>{cell.label}</summary><p>{cell.note}</p><EvidenceList items={[cell.proof]}/>
        </details> : '—'}</td>)}
      </tr>)}</tbody></table>
    </div>
  </section>
}

function Progress({ detail }: { detail: Attributes }) {
  const q = detail.question
  const sequence: Attributes[] = q.events.map((row:Attributes,i:number) => ({...row,index:i + 1})).reverse()
  return <>
    <section className="rp-panel" id="rounds">
      <div className="rp-line"><h2>第 {q.round} 轮追踪</h2>
        <small>{stateName(q.status)} · 首次提出 {q.since} {q.expires && ' · 观察至 ' + q.expires}</small>
      </div>
      {q.originalQuestion && q.originalQuestion !== q.title && <p>原问题　{q.originalQuestion}</p>}
      {q.round > 1 && <p>本轮从 {q.roundSince || '待核日期'} 开始。旧轮次材料单列，供回查。</p>}
      {q.condition && <p>来源要求　{q.condition}</p>}
      {q.remaining && <p>尚待回答　{q.remaining}</p>}
      {q.outcome && <p>本轮结果　{stateName(q.outcome)}</p>}
      <div className="rp-line">
        <a href={'/research?view=questions&from=' + q.since}>同日提出的问题 ↗</a>
        <a href={'/research?view=questions&updated=' + q.day}>同日有进展的问题 ↗</a>
        {q.report && <a href={'/library/report?day=' + q.report.day}>{q.report.grp} · {q.report.day} ↗</a>}
      </div>
    </section>
    {detail.trace && <Tracking trace={detail.trace}/>}
    {!!q.facets.length && <section className="rp-panel" id="facets">
      <div className="rp-line"><h2>问题拆解</h2>
        <small>已回答 {q.facetStats.answered} / {q.facetStats.total} · 必须回答的还有 {q.facetStats.requiredUnresolved} 项</small>
      </div>
      {q.facets.map((row:Attributes) => <article key={row.id} className="rp-card">
        <div className="rp-line"><strong>{row.id} · {stateName(row.status)}</strong>
          <small>{row.required ? '必答' : '选答'} · 第 {row.round} 轮 {row.answered_day || ''}</small>
        </div>
        <h3>{row.text}</h3>
        {row.scope && <p>适用范围　{row.scope}</p>}
        {row.source_requirement && <p>来源要求　{row.source_requirement}</p>}
        {row.completion_criteria && <p>完成标准　{row.completion_criteria}</p>}
        {row.hasPriorRoundMaterial && <p className="rp-muted">含旧轮次材料，需在本轮重新核实。</p>}
        {row.note && <p>{row.note}</p>}
        {row.remaining && <p>待解　{row.remaining}</p>}
        <References row={row}/>
      </article>)}
    </section>}
    <section className="rp-panel" id="receipts">
      <div className="rp-line"><h2>进展时间线</h2><small>{q.events.length} 条公开记录 · 最近在前</small></div>
      {!sequence.length && <p className="rp-muted">还没有可查的进展回执。</p>}
      {sequence.map(row => <article className="rp-card" key={row.index} id={'receipt-' + row.index}>
        <div className="rp-line">
          <a href={'#receipt-' + row.index}>#{row.index}</a><time>{row.day}</time>
          <strong>{Object.hasOwn(eventKindNames,row.kind) ? eventKindNames[row.kind] : '进展记录'}</strong>
          <small>第 {row.round} 轮{row.round < q.round ? ' · 旧轮次' : ''}</small>
          {row.status && <small>{stateName(row.status)}</small>}
          {row.facetIds.length > 0 && <small>{row.facetIds.join('、')}</small>}
        </div>
        {row.note && <p>{row.note}</p>}{row.remaining && <p>待解　{row.remaining}</p>}
        <div className="rp-line">
          {row.factDate && <small>事实发生 {row.factDate}</small>}
          {row.availableDate && <small>材料可得 {row.availableDate}</small>}
          {row.responsible && <small>负责人 {row.responsible}</small>}
          {row.applicableScope && <small>适用范围 {row.applicableScope}</small>}
          {row.outcome && <small>结果 {stateName(row.outcome)}</small>}
        </div>
        <References row={row}/>
      </article>)}
    </section>
  </>
}

function JudgmentEvidence({ detail }: { detail: Attributes }) {
  const previous = detail.comparison
  return <>
    {previous && <section className="rp-panel" id="compare">
      <div className="rp-line"><h2>与第 {previous.version} 版对照</h2>
        <a href={previous.href}>打开当时版本 ↗</a></div>
      <p>{previous.title === detail.title ? '标题未变' : '此前标题　' + previous.title}</p>
      {previous.fields.length ? <p>本版变化　{previous.fields.join('、')}</p> : <p>正文没有实质变化。</p>}
      <Fold title="查看前一版原文" count={previous.sections.length + ' 节'}>
        {previous.sections.map((s:Attributes,i:number) => <article key={i} className="rp-card"><b>{s.title}</b><p>{s.text}</p></article>)}
      </Fold>
    </section>}
    {!!detail.roles?.length && <section className="rp-panel" id="evidence">
      <h2>支持、反证与背景</h2>
      {detail.roles.map((row:Attributes,i:number) => <article key={i} className="rp-card">
        <div className="rp-line"><b>{row.role === 'support' ? '支持' : row.role === 'counter' ? '反证' : '背景'}</b>
          {row.key && <small>关键依据</small>}</div>
        {row.reason && <p>{row.reason}</p>}{row.detail && <p>{row.detail}</p>}
        {row.proof ? <EvidenceList items={[row.proof]}/> : <small>原件或引文无法核对。</small>}
      </article>)}
    </section>}
  </>
}

function Validation({ data }: { data: Attributes }) {
  return <section className="rp-panel">
    <h2>验证标准与观察</h2>
    {data.tests.map((row:Attributes,i:number) => <article key={i} className="rp-card">
      <b>{row.id} · {row.rule}</b><p>{row.result || '尚无可核对的验证结果。'}</p>
      {row.outcome && <small>{row.outcome === 'pass' ? '通过' : row.outcome === 'fail' ? '未通过' : stateName(row.outcome)}</small>}
    </article>)}
    {!data.tests.length && <p>暂未登记验证标准。</p>}
    {data.observations.map((row:Attributes,i:number) => <article key={i} className="rp-card">
      <small>{row.day} · 实际观察</small><p>{row.result}</p></article>)}
    {!!data.alternatives.length && <Fold title="其他解释" count={data.alternatives.length + ' 条'}>
      {data.alternatives.map((text:string,i:number) => <p key={i}>{text}</p>)}
    </Fold>}
  </section>
}

function Discussion({ detail }: { detail: Attributes }) {
  return <section className="rp-panel">
    <div className="rp-line"><h2>学科视角与讨论</h2><a href={'/research?view=board&day=' + detail.day}>回到当日研究板 ↗</a></div>
    {detail.findings.map((row:Attributes,i:number) => <article key={i} className="rp-card">
      <b>{row.discipline} · {row.view}</b><p>{row.finding}</p>
      {!!row.sourceIndexes.length && <small>依据 {row.sourceIndexes.join('、')}</small>}
    </article>)}
    {detail.discussion.map((row:Attributes,i:number) => <article key={i} className="rp-card">
      <b>{row.originDiscipline || row.originView} × {row.responderDiscipline || row.responderView}</b>
      {row.outcome && <small> · {row.outcome}</small>}
      {row.originalClaim && <p>原判断　{row.originalClaim}</p>}{row.objection && <p>质疑　{row.objection}</p>}
      {row.revisedClaim && <p>修订　{row.revisedClaim}</p>}{row.summary && <p>{row.summary}</p>}
      {row.unresolved && <p>未解决　{row.unresolved}</p>}
      {row.addedIndependentSource && <small>新增独立来源　{row.newSourceIndexes.join('、')}</small>}
    </article>)}
    {detail.archived ? <p className="rp-muted">早期档案只有标题，暂无可核对原件。</p> :
      <><h3>核验依据 · {detail.proofs.length} 处引文{detail.independentFamilies ? ' · ' + detail.independentFamilies + ' 组独立来源' : ''}</h3>
        <EvidenceList items={detail.proofs}/></>}
  </section>
}

export function RecordParts({ detail }: { detail: Attributes }) {
  if (detail.question) return <Progress detail={detail}/>
  if (detail.validation) return <Validation data={detail.validation}/>
  if (detail.boardId) return <Discussion detail={detail}/>
  return <JudgmentEvidence detail={detail}/>
}

export function RecordTools({ readerId, detail }: { readerId: string; detail: Attributes }) {
  const claim = readerId.startsWith('judgment-')
  const space = claim ? 'claim' : detail.question ? 'question' : detail.validation ? 'mission' : null
  const kind = claim ? 'stance' : detail.question ? 'research' : 'interest'
  const target = detail.version || detail.choiceVersion || detail.fingerprint
  const title = detail.title
  const mark = {id:readerId + (detail.version ? '-v' + detail.version : ''),title,day:detail.day,
    grp:detail.tags[0] || '研究',url:detail.href}
  const refs = detail.question?.judgment ? [{id:detail.question.judgment,version:detail.question.version}]
    : detail.judgment ? [{id:detail.judgment, version:detail.judgment_version}] : []
  return <>
    <div className="rp-line">
      <Save item={mark} full/>
      {space && <LibraryLinks compact target={{space,id:detail.id,version:detail.version}}/>}
      {detail.current > detail.version && <a href={'/research/' + readerId + '?v=' + detail.current}>
        查看最新第 {detail.current} 版 ↗</a>}
    </div>
    {!detail.archived && <DecisionControls kind={kind} id={kind === 'interest' ? readerId : detail.id}
      title={title} href={detail.href} version={target}/>}
    <ParticipationPanel readerId={readerId} title={title} href={detail.href} linkedJudgments={refs}
      initialState={{target_version:target,challenge_target:claim ? {version:detail.version} : null}}/>
  </>
}

