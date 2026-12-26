// Adapted from IntelligentOS-APP agentos/ui/components/question-review.tsx (MIT).
import type { Attributes } from '../../ui/client/types'
import { route, labels } from '../../shared/catalog.js'
import { reviewDisplay } from './review-display'

const RELATION_META = [
  ['nonEmptyCitations', '正文引用', '对应正文里实际提到的出处或主线，不和按日期浏览混在一起。'],
  ['sameDayBrowse', '同日浏览', '仅按同一日期或周期归在一起，方便翻阅，不算引用或证据。'],
  ['editorial', '编辑关联', '按采写主题选配的对读或延伸，不增加证据数量。'],
  ['keywordCandidates', '关键词线索', '仅因词语相近召回，还没有逐条核对语境。'],
]

function OriginalPill({ item }: { item: Attributes }) {
  const cls = item.status === 'verified' ? 'origChip' : 'origChip isWarn'
  const suffix = item.status === 'verified' ? '' : `（${item.status_zh}）`
  if (item.readable && item.href) {
    return (
      <a data-mm-label={item.title} className={cls} href={item.href}>
        {item.title}
        {suffix} ↗
      </a>
    )
  }
  return (
    <span className={cls}>
      {item.title}
      {suffix}
    </span>
  )
}

export function QuestionReview({ review, relations }: { review: Attributes | null; relations: Attributes }) {
  if (!review) return null
  const {
    is_substantive: substantive,
    is_private_reading: privateReading,
    headline_focus: focus,
    summary: rawSummary,
    changes_and_counters: cc,
    directions_and_research: dr,
    trials_and_decisions: td,
    missing,
    delivery_notice: delivery,
  } = review
  const relCounts = RELATION_META.map(([k, title, tip]) => ({ key: k, title, tip, rows: relations?.[k] || [] }))
  const hasAnyRel = relCounts.some((g) => g.rows.length > 0)

  // Private reading pages stay strictly read-only here and never expose private notes, income or local paths.
  if (privateReading) {
    return (
      <details className="reviewCompact">
        <summary data-mm-label={'问题回查' + '私人阅读内容，仅在本机查看'}>
          <b>问题回查</b>
          <span>私人阅读内容，仅在本机查看</span>
        </summary>
        <div className="reviewBody">
          <p className="reviewSub">
            {review.readonly_reason ||
              '这一页属于你的私人书摘、个人联读或私人选择，只供本机阅读，不接入公共问题回查。'}
          </p>
        </div>
      </details>
    )
  }

  const display = reviewDisplay({ ...rawSummary, judgments: cc?.judgments })
  const summary = { ...rawSummary, ...display, originals_count: display.originals.length }
  const supporting = (
    <>
      {display.receipts.length > 0 && (
        <details className="nestedOriginals">
          <summary data-mm-label={'研究执行回执（' + display.receipts.length + '）'}>
            研究执行回执（{display.receipts.length}）
          </summary>
          <p className="reviewSub">回执记录了研究中做过的事，不计入外部原件数。</p>
          <ul className="reviewList">
            {display.receipts.map((o) => (
              <li key={o.path}>
                <OriginalPill item={o} />
                <div className="techId">{o.path}</div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {display.unclassified.length > 0 && (
        <p className="reviewSub">另有 {display.unclassified.length} 项来源待确认，暂不计为证据。</p>
      )}
    </>
  )

  // Ordinary non-question pages stay collapsed into one light bar instead of an empty workflow.
  if (!substantive) {
    return (
      <details className="reviewCompact">
        <summary data-mm-label={'问题回查' + '本页暂无关联判断、研究或试验决定'}>
          <b>问题回查</b>
          <span>本页暂无关联判断、研究或试验决定</span>
        </summary>
        <div className="reviewBody">
          {summary.originals.length > 0 && (
            <div className="origRow">
              {summary.originals.slice(0, 4).map((o: Attributes) => (
                <OriginalPill key={o.path} item={o} />
              ))}
            </div>
          )}
          {summary.originals.length > 4 && (
            <details className="nestedOriginals">
              <summary data-mm-label={'展开其余' + (summary.originals.length - 4) + '份原件'}>
                展开其余 {summary.originals.length - 4} 份原件
              </summary>
              <ul className="reviewList">
                {summary.originals.slice(4).map((o: Attributes) => (
                  <li key={o.path}>
                    {o.readable && o.href ? (
                      <a data-mm-label={o.title} href={o.href}>
                        {o.title} ↗
                      </a>
                    ) : (
                      <b>{o.title}</b>
                    )}{' '}
                    <span>（{o.status_zh}）</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {supporting}
          {hasAnyRel && (
            <div className="relGrid">
              {relCounts
                .filter((g) => g.rows.length > 0)
                .map((g) => (
                  <div className="reviewCard" key={g.key}>
                    <div className="reviewMeta">
                      <b>{g.title}</b>
                      <span>{g.rows.length} 条</span>
                    </div>
                    <p className="reviewSub">{g.tip}</p>
                    <ul className="reviewList">
                      {g.rows.slice(0, 5).map((r: Attributes) => (
                        <li key={r.id + r.reason}>
                          <a data-mm-label={r.title || r.grp} href={route(r.id)}>
                            {r.title || r.grp}
                          </a>{' '}
                          <small>{labels[r.kind] || r.kind}</small>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          )}
          {missing.length > 0 && <p className="reviewSub">{missing.join('，')}。</p>}
        </div>
      </details>
    )
  }

  const topJudgment = summary.judgment_versions[0]
  const matDate = summary.material_dates[0] || ''
  const topUnresolved = summary.unresolved.slice(0, 2)
  const topReviewDate = display.topDate
  const topOwner = summary.owners[0] || ''
  const previewOriginals = [...summary.originals]
    .sort(
      (a, b) =>
        Number(b.status === 'verified' && !!b.href && b.readable) -
        Number(a.status === 'verified' && !!a.href && a.readable),
    )
    .slice(0, 3)

  return (
    <section className="reviewBlock" aria-label="问题回查">
      <div className="reviewHead">
        <h2>问题回查</h2>
        <span className="reviewTag">按本机已有记录整理</span>
      </div>

      <div className={'focusBanner tone-' + (focus?.tone || 'neutral')}>
        <span className="pillTag">{focus?.tag || '当前状态'}</span>
        <p>{focus?.summary}</p>
      </div>

      <div className="digestGrid">
        <div className="digestItem">
          <span className="digestLabel">材料与判断</span>
          <p>
            {matDate ? `材料核对到 ${matDate}` : '暂无近期材料日期'}
            {topJudgment
              ? `，当前第 ${topJudgment.version} 版判断${topJudgment.reviewed_outcome_zh || topJudgment.lifecycle_zh}`
              : '，尚未登记对应判断'}
            {summary.judgment_versions.length > 1 ? `（共 ${summary.judgment_versions.length} 条判断）` : ''}
          </p>
          {topJudgment?.material_and_verdict_separated && (
            <small className="sepHint">材料或复核已更新，判断结论仍维持原样。</small>
          )}
        </div>
        <div className="digestItem">
          <span className="digestLabel">近期未决与复查</span>
          <p>{topUnresolved.length ? topUnresolved[0] : '目前没有登记的未决项。'}</p>
          <small>
            {[topOwner && `目前由${topOwner}跟进`, topReviewDate].filter(Boolean).join(' · ') ||
              '尚未设定下一次复查日期'}
          </small>
        </div>
      </div>

      {previewOriginals.length > 0 && (
        <div className="origBar">
          <span className="digestLabel">
            原件已核 {display.verifiedCount} / {summary.originals_count}
          </span>
          <div className="origRow">
            {previewOriginals.map((o) => (
              <OriginalPill key={o.path} item={o} />
            ))}
            {summary.originals_count > previewOriginals.length && (
              <span className="moreHint">
                其余 {summary.originals_count - previewOriginals.length} 份可在下方原件清单展开
              </span>
            )}
          </div>
        </div>
      )}

      <details className="reviewSection">
        <summary data-mm-label="变化与反例">
          变化与反例{' '}
          <small>
            {cc.judgments.length} 条判断{cc.direction_weaken.length ? ' · 含削弱信号' : ''}
          </small>
        </summary>
        <div className="reviewBody">
          {!cc.judgments.length && !cc.direction_weaken.length && (
            <p className="reviewEmpty">本页暂无关联判断的变化或反例记录。</p>
          )}
          {cc.judgments.map((j: Attributes) => (
            <article className="reviewCard" key={j.id}>
              <div className="reviewMeta">
                <a data-mm-label={j.headline} href={'/research/judgment-' + j.id + '?v=' + j.version}>
                  <b>{j.headline}</b>
                </a>
                <span>第 {j.version} 版</span>
                <span>{j.lifecycle_zh}</span>
                <span>{j.reviewed_outcome_zh || j.head_outcome_zh}</span>
                <span>
                  已核支持 {j.support_count} / 已核反证 {j.counter_count}
                </span>
              </div>
              <div className="splitVerdict">
                <div>
                  <strong>材料与核查</strong>
                  <p>
                    {j.latest_receipt
                      ? `${j.latest_receipt.date} ${j.latest_receipt.kind_zh}，${j.latest_receipt.reason}`
                      : j.material_updated_at
                        ? `最近原件或复核日期 ${j.material_updated_at}`
                        : '暂无更新核查记录'}
                  </p>
                </div>
                <div>
                  <strong>判断版本</strong>
                  <p>
                    当前第 {j.version} 版
                    {j.reviewed_version ? '，最近复查第 ' + j.reviewed_version + ' 版（' + j.reviewed_outcome_zh + '）' : '，暂无复查版本'}
                    {j.last_reviewed ? '，复查日 ' + j.last_reviewed : ''}
                  </p>
                </div>
              </div>
              {j.material_and_verdict_separated && (
                <p className="reviewNote">材料或复核有更新，判断结论没有改动。</p>
              )}
              {(j.before || j.after) && (
                <p className="reviewDiff">
                  {j.before ? `此前认为${j.before}，现在${j.after || j.reason}` : j.after || j.reason}
                </p>
              )}
              {j.history.length > 0 && (
                <details className="nestedOriginals">
                  <summary>判断历史（{j.history.length}）</summary>
                  <ol className="reviewList">
                    {j.history.map((v: Attributes) => (
                      <li key={v.version}>
                        <a href={'/research/judgment-' + j.id + '?v=' + v.version}>
                          第 {v.version} 版{v.cited ? ' · 本文引用' : ''} · {v.date} {v.outcome}
                        </a>
                        {v.summary && <p>{v.summary}</p>}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
              {j.counters.length > 0 && (
                <ul className="reviewList">
                  {j.counters.map((c: Attributes) => (
                    <li key={c.ref + c.path}>
                      <span className="pillTag">反证</span> {c.reason}{' '}
                      {c.readable ? (
                        <a data-mm-label={c.title} href={route(review.reader_id) + '/source?k=' + c.key}>
                          {c.title} ↗
                        </a>
                      ) : (
                        <small>
                          {c.title}（{c.status_zh}）
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {j.counter_conditions.length > 0 && (
                <p className="reviewSub">
                  出现这些情况会削弱判断，
                  {j.counter_conditions
                    .slice(0, 3)
                    .map((c: Attributes) => `${c.text}${c.expected_by ? `（看至 ${c.expected_by}）` : ''}`)
                    .join('、')}
                  。
                </p>
              )}
              {j.alternatives.length > 0 && (
                <p className="reviewSub">
                  尚未排除的解释，
                  {j.alternatives
                    .slice(0, 2)
                    .map((a: Attributes) => a.statement)
                    .join('、')}
                  。
                </p>
              )}
              <div className="reviewLinks">
                <a data-mm-label="去这条判断提出质疑或看回应" href={'/research/judgment-' + j.id + '?v=' + j.version + '#participate'}>
                  去这条判断提出质疑或看回应 →
                </a>
                <small>
                  判断编号 {j.id}
                  {j.next_review ? ` · 下次复查 ${j.next_review}` : ''}
                </small>
              </div>
            </article>
          ))}
          {cc.direction_weaken.map((w: Attributes) => (
            <div className="reviewCard" key={w.future}>
              <div className="reviewMeta">
                <b>{w.future} 方向草案里的削弱信号</b>
                <span>仅供对照，不算外部证据</span>
              </div>
              <ul className="reviewList">
                {w.signals.map((s: string, i: number) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>

      {dr.questions.length > 0 && (
        <details className="reviewSection">
          <summary>关联问题与进度 <small>{dr.questions.length} 个问题</small></summary>
          <div className="reviewBody">
            {dr.questions.map((q: Attributes) => (
              <article className="reviewCard" key={q.id}>
                <div className="reviewMeta">
                  <span>{q.status_zh}</span><time>{q.day}</time>
                  {q.expires && <span>核实期限 {q.expires}</span>}
                </div>
                <h4><a href={'/research/' + q.id}>{q.title}</a></h4>
                {q.last && <p>{q.last}</p>}
                {q.remaining && <p className="reviewWarn">待核实 · {q.remaining}</p>}
              </article>
            ))}
          </div>
        </details>
      )}

      <details className="reviewSection">
        <summary data-mm-label="方向与研究">
          方向与研究{' '}
          <small>
            {dr.directions.length} 方向 · {dr.missions.length} 研究 · {dr.gaps.length} 缺口
          </small>
        </summary>
        <div className="reviewBody">
          {!dr.directions.length && !dr.missions.length && !dr.gaps.length && !dr.handoffs.length && (
            <p className="reviewEmpty">本页暂无关联的方向、研究任务或登记缺口。</p>
          )}
          {dr.directions.map((d: Attributes) => (
            <div className="reviewCard" key={d.id}>
              <div className="reviewMeta">
                <b>{d.id}</b>
                <span>{d.status_zh}</span>
              </div>
              <h4>
                {d.readable ? <a data-mm-label={d.title} href={route('future-' + d.id.slice(2))}>
                  {d.title}
                </a> : d.title}
              </h4>
              {d.statement && <p>{d.statement}</p>}
            </div>
          ))}
          {dr.missions.map((m: Attributes) => (
            <div
              className={'reviewCard ' + (m.status === 'waiting' || m.next_kind === 'wait' ? 'isWaiting' : '')}
              key={m.id}
            >
              <div className="reviewMeta">
                <b>研究 · 第 {m.version} 版</b>
                <span>{m.status_zh}</span>
                {m.next_kind_zh && <span>下一步 {m.next_kind_zh}</span>}
              </div>
              <h4><a href={'/research/mission-' + m.id + '?v=' + m.version}>{m.question}</a></h4>
              {m.result && <p>{m.result}</p>}
              {m.waiting_for && (
                <p className="reviewWarn">
                  <span className="pillTag">正在等待</span> {m.waiting_for}
                </p>
              )}
              {m.wake_conditions.length > 0 && (
                <ul className="reviewList">
                  {m.wake_conditions.map((w: string, i: number) => (
                    <li key={i}>触发继续的条件，{w}</li>
                  ))}
                </ul>
              )}
              {m.next_reason && !m.waiting_for && <p className="reviewSub">{m.next_reason}</p>}
              <small className="techId">研究编号 {m.id}</small>
            </div>
          ))}
          {dr.gaps.map((g: Attributes) => (
            <div className={'reviewCard ' + (g.status === 'retired' ? 'isStopped' : '')} key={g.id}>
              <div className="reviewMeta">
                <b>{g.statement}</b>
                <span>{g.status_zh}</span>
                <span>由{g.route_zh}跟进</span>
              </div>
              {g.reason && (
                <p>
                  <span className="pillTag">{g.status === 'retired' ? '停止理由' : '目前说明'}</span> {g.reason}
                </p>
              )}
              <small className="techId">
                缺口编号 {g.id} · 第 {g.version} 版
              </small>
            </div>
          ))}
          {dr.handoffs.map((h: Attributes) => (
            <div className="reviewCard isWaiting" key={h.id}>
              <div className="reviewMeta">
                <b>研究交接</b>
                <span>{h.status_zh}</span>
              </div>
              <p>{h.question}</p>
              {h.waiting_condition && (
                <p className="reviewWarn">
                  <span className="pillTag">等待条件</span> {h.waiting_condition}
                </p>
              )}
              <small className="techId">
                交接编号 {h.id}
                {h.mission ? ` · 对应研究 ${h.mission}` : ''}
              </small>
            </div>
          ))}
        </div>
      </details>

      <details className="reviewSection">
        <summary data-mm-label="试验与决定">
          试验与决定{' '}
          <small>
            {td.trials.length} 试验 · {td.decisions.length} 决定
          </small>
        </summary>
        <div className="reviewBody">
          {!td.trials.length && !td.decisions.length && (
            <p className="reviewEmpty">本页暂无登记的试验方案或决定记录。</p>
          )}
          {td.trials.map((t: Attributes) => (
            <div className="reviewCard" key={t.kind + t.id + t.version}>
              <div className="reviewMeta">
                <b>{t.title}</b>
                <span>{t.status_zh}</span>
              </div>
              {t.protocol && <p>{t.protocol}</p>}
              {t.criteria.length > 0 && (
                <ul className="reviewList">
                  {t.criteria.map((c: string, i: number) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              )}
              {t.evaluations.length > 0 && (
                <ul className="reviewList">
                  {t.evaluations.map((e: Attributes, i: number) => (
                    <li key={i}>
                      <b>{e.criterion}</b>（{e.outcome}）{e.result}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {td.decisions.map((d: Attributes) => (
            <div className={'reviewCard ' + (d.stopped ? 'isStopped' : '')} key={d.kind + d.id}>
              <div className="reviewMeta">
                <b>{d.id}</b>
                <span>{d.status_zh}</span>
                {d.stopped && <span className="stopBadge">已停止</span>}
              </div>
              {d.reason && <p>{d.reason}</p>}
            </div>
          ))}
        </div>
      </details>

      {(rawSummary.originals.length > 0 ||
        hasAnyRel ||
        summary.unresolved.length > 1 ||
        summary.review_dates.length > 0) && (
        <details className="reviewSection">
          <summary data-mm-label="原件清单、复查安排与关联">
            原件清单、复查安排与关联 <small>{summary.originals_count} 原件</small>
          </summary>
          <div className="reviewBody">
            {summary.originals.length > 0 && (
              <div className="reviewCard">
                <div className="reviewMeta">
                  <b>登记原件与指纹核对</b>
                  <span>共 {summary.originals_count} 份</span>
                </div>
                <ul className="reviewList">
                  {summary.originals.slice(0, 8).map((o: Attributes) => (
                    <li key={o.path}>
                      {o.readable && o.href ? (
                        <a data-mm-label={o.title} href={o.href}>
                          {o.title} ↗
                        </a>
                      ) : (
                        <b>{o.title}</b>
                      )}{' '}
                      <span>（{o.status_zh}）</span>
                      <div className="techId">
                        {o.path}
                        {o.date ? ` · ${o.date}` : ''}
                        {o.sha256_prefix ? ` · 指纹 ${o.sha256_prefix}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
                {summary.originals.length > 8 && (
                  <details className="nestedOriginals">
                    <summary data-mm-label={'展开其余' + (summary.originals.length - 8) + '份原件'}>
                      展开其余 {summary.originals.length - 8} 份原件
                    </summary>
                    <ul className="reviewList">
                      {summary.originals.slice(8).map((o: Attributes) => (
                        <li key={o.path}>
                          {o.readable && o.href ? (
                            <a data-mm-label={o.title} href={o.href}>
                              {o.title} ↗
                            </a>
                          ) : (
                            <b>{o.title}</b>
                          )}{' '}
                          <span>（{o.status_zh}）</span>
                          <div className="techId">
                            {o.path}
                            {o.date ? ` · ${o.date}` : ''}
                            {o.sha256_prefix ? ` · 指纹 ${o.sha256_prefix}` : ''}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
            {(summary.unresolved.length > 1 || summary.review_dates.length > 0) && (
              <div className="reviewCard">
                <div className="reviewMeta">
                  <b>全部未决点与复查安排</b>
                </div>
                <ul className="reviewList">
                  {summary.unresolved.map((u: string, i: number) => (
                    <li key={'u' + i}>{u}</li>
                  ))}
                  {summary.review_dates.map((d: string, i: number) => (
                    <li key={'d' + i}>{d}</li>
                  ))}
                </ul>
              </div>
            )}
            {supporting}
            {hasAnyRel && (
              <div className="relGrid">
                {relCounts.map((g) => (
                  <div className="reviewCard" key={g.key}>
                    <div className="reviewMeta">
                      <b>{g.title}</b>
                      <span>{g.rows.length} 条</span>
                    </div>
                    <p className="reviewSub">{g.tip}</p>
                    {g.rows.length > 0 ? (
                      <ul className="reviewList">
                        {g.rows.slice(0, 6).map((r: Attributes) => (
                          <li key={r.id + r.reason}>
                            <a data-mm-label={r.title || r.grp} href={route(r.id)}>
                              {r.title || r.grp}
                            </a>{' '}
                            <small>
                              {labels[r.kind] || r.kind} · {r.reason}
                            </small>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="reviewEmpty">暂无</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>
      )}

      {(missing.length > 0 || delivery) && (
        <p className="reviewMissing">
          {missing.length > 0 && <span>{missing.join('，')}。</span>}
          {delivery && (
            <>
              {' '}
              <a data-mm-label="查看最近收录情况" href="/status">
                查看最近收录情况 ↗
              </a>
            </>
          )}
        </p>
      )}
    </section>
  )
}
