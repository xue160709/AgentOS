// Adapted from IntelligentOS-APP (MIT), see LICENSE.IntelligentOS.
import { LibraryLinks } from '../../ui/links/LibraryLinks'
import type { Attributes } from '../../ui/client/types'
import { ArrowUpRight } from 'lucide-react'
import { Section } from '../../ui/components/Section'
import { DecisionControls } from '../research/decision-controls'

/**
 * Pure browser-safe Discovery labels and text helpers
 * extracted from `discovery-data.js`.
 */

export function readableAction(text: string) {
  return (text || '')
    .replace(/由 D4 (?=用同一组)/gu, '试验中')
    .replace(/(^|[。，“”\s])D3 (?=先查)/gu, '$1')
    .replace(/(^|[。，“”\s])D4 (?=以同批|用同一组)/gu, '$1试验中')
}

function formatLines(start: number, end: number) {
  if (!Number.isInteger(start) || start < 1) return ''
  return end && end !== start ? `第 ${start}–${end} 行` : `第 ${start} 行`
}

function defaultSupportText(role: string) {
  if (role === 'first_evidence') return '首次发现该问题的原件'
  if (role === 'counter') return '指向相反结果或边界的原件'
  if (role === 'context') return '提供背景的原件'
  return '支撑当前问题的原件'
}

export default function VerifiedProblem({item}: {item:Attributes}) {
  const id = item.problemId
  const selfHref = '/discovery/' + encodeURIComponent(item.problemId)
  const showSeparateNextCheck = Boolean(
    item.falsification.nextCheck && item.falsification.nextCheck !== item.activeTask,
  )

  return (
    <Section kind="archive">
      <article className="narrow discPage">
        <div className="crumb">
          <a href="/discovery">返回问题列表</a>
          <span>/</span>
          <a data-mm-label="收录与更新" href="/status">
            收录与更新
          </a>
          <span>/</span>
          <span>主动问题回查</span>
        </div>

        {item.version < item.latestVersion && (
          <div className="notice">
            <b>正在看历史版本 · 第 {item.version} 版</b>
            <p>
              最新为第 {item.latestVersion} 版 ·{' '}
              <a data-mm-label="看最新版" href={selfHref}>
                看最新版 →
              </a>
            </p>
          </div>
        )}

        {item.hasEvidenceDrift && (
          <div className="discWarn">
            <b>{item.driftedEvidenceCount} 处原件未通过本次核对</b> · 原文、上下文与摘注已隐藏 · 请复核后再用
          </div>
        )}

        <div className="eyebrow">
          {item.originModeZh}
          <span>/</span>
          {item.gapKindZh}
          <span>/</span>
          {item.statusZh}
        </div>
        <h1>{item.originalQuestion}</h1>
        <LibraryLinks target={{ space: 'discovery', id, version: item.version, title: item.currentQuestion }}/>
        <DecisionControls kind="interest" id={'discovery:' + id} version={item.version}
          href={selfHref + '?v=' + item.version} title={item.currentQuestion}
          actions={[{key:'yes',label:'继续关注'},{key:'no',label:'暂不关注'}]} />
        <p className="muted">
          只读回查 · 冻结日 {item.frozenAsOf} · 更新于 {item.savedAtDisplay} · 第 {item.version} 版 · 共{' '}
          {item.latestVersion} 版
        </p>

        <section className="discFocus" aria-label="目前在验证">
          <div className="meta">下一步 · {item.nextStepZh}</div>
          {item.activeTask && <h2>{item.isReframed ? item.activeTask : readableAction(item.activeTask)}</h2>}
          {item.isReframed && <p className="muted">已调整验证焦点 · 原问题见页首</p>}
          <p>
            <b>依据</b> · {readableAction(item.reason)}
          </p>
          {item.waitingCondition && (
            <p>
              <b>等待条件</b> · {item.waitingCondition}
            </p>
          )}
        </section>

        <dl className="discMetaGrid" aria-label="来源与交接安排">
          <div>
            <dt>提问来源</dt>
            <dd>{item.originModeZh}</dd>
          </div>
          <div>
            <dt>缺少什么</dt>
            <dd>{item.gapKindZh}</dd>
          </div>
          <div>
            <dt>接手方</dt>
            <dd>{item.owner}</dd>
          </div>
          <div>
            <dt>复查时间</dt>
            <dd>{item.nextReview || '已停止 · 不再复查'}</dd>
          </div>
          <div>
            <dt>当前进度</dt>
            <dd>{item.statusZh}</dd>
          </div>
          <div>
            <dt>原件核对</dt>
            <dd>
              {item.hasEvidenceDrift
                ? `本次已核对 ${item.verifiedEvidenceCount} / ${item.totalEvidenceCount} 处 · 本次有效独立来源 ${item.liveIndependentSources} 份 · 登记时 ${item.recordedIndependentSources} 份`
                : `本次已核对 ${item.verifiedEvidenceCount} 处 · 登记时独立来源 ${item.recordedIndependentSources} 份`}
            </dd>
          </div>
        </dl>

        <section className="discSection" aria-label="原件证据与核对">
          <h2>
            哪条材料支撑哪句 <sup>{item.totalEvidenceCount}</sup>
          </h2>
          <p className="muted">打开即核对原件摘要、引文与行号 · 未通过核对时不显示内容</p>
          {item.evidence.map((ev: Attributes, idx: number) => (
            <div className="discEvidence" key={ev.refId + '-' + idx}>
              <div className="discTags">
                <span className={ev.role === 'counter' ? 'discBadge alert' : 'discBadge'}>{ev.roleZh}</span>
                <span className="discBadge neutral">
                  {ev.sourceFamily ? '来源 · ' + ev.sourceFamily : '来源待标'}
                </span>
                {ev.eventTime && <span className="discBadge neutral">发生 · {ev.eventTime}</span>}
                {ev.verified ? (
                  <span className="discBadge">本次已核对 · {formatLines(ev.lineStart, ev.lineEnd)}</span>
                ) : (
                  <span className="discBadge alert">{ev.statusZh}</span>
                )}
              </div>
              {ev.verified ? (
                <>
                  <p className="discSupport">
                    <b>支撑</b> · {ev.note || defaultSupportText(ev.role)}
                  </p>
                  <blockquote>{ev.quote}</blockquote>
                  {ev.truncated && (
                    <details className="discNote">
                      <summary data-mm-label="完整核验引文">完整核验引文</summary>
                      <blockquote>{ev.fullQuote}</blockquote>
                    </details>
                  )}
                  {ev.context && ev.context.lines.length > 0 && (
                    <details className="discCtx">
                      <summary data-mm-label="核对上下文">
                        核对上下文 · {formatLines(ev.context.windowStart, ev.context.windowEnd)}
                      </summary>
                      <div className="discCtxLines">
                        {ev.context.truncatedBefore && <div className="discEllipsis">… 前文省略</div>}
                        {ev.context.lines.map((ln: Attributes) => (
                          <div className="discCtxRow" key={ln.line}>
                            <span className="discLineNo">{ln.line}</span>
                            <span className="discLineText">
                              {ln.ellipsisStart ? '…' : ''}
                              {ln.before}
                              {ln.match ? <mark>{ln.match}</mark> : null}
                              {ln.after}
                              {ln.ellipsisEnd ? '…' : ''}
                            </span>
                          </div>
                        ))}
                        {ev.context.truncatedAfter && <div className="discEllipsis">… 后文省略</div>}
                      </div>
                      {ev.context.skippedSensitive > 0 && (
                        <p className="discNote">相邻 {ev.context.skippedSensitive} 行含敏感或私有标记 · 已略去</p>
                      )}
                    </details>
                  )}
                  {ev.sameSourceCount > 1 && <p className="discNote">同源材料 · 独立来源只计一次</p>}
                </>
              ) : (
                <p className="discHidden">原件未通过本次核对 · {ev.statusZh} · 原文、上下文与摘注已隐藏</p>
              )}
            </div>
          ))}
        </section>

        <section className="discSection" aria-label="竞争解释">
          <h2>竞争解释</h2>
          {item.alternatives.length > 0 ? (
            item.alternatives.map((alt: Attributes, i: number) => (
              <div className="discAlt" key={i}>
                <div className="discTags">
                  <span className="discBadge neutral">{alt.kindZh}</span>
                  <span className={alt.status === 'open' ? 'discBadge warn' : 'discBadge neutral'}>
                    {alt.statusZh}
                  </span>
                </div>
                <p>{alt.statement}</p>
                {alt.why && <p className="discNote">说明 · {alt.why}</p>}
              </div>
            ))
          ) : (
            <p className="muted">暂未登记竞争解释</p>
          )}
        </section>

        <section className="discSection" aria-label="反证与核查">
          <h2>什么观察会推翻它</h2>
          {item.falsification.observations.length > 0 ? (
            <ul className="discBullets">
              {item.falsification.observations.map((obs: string, i: number) => (
                <li key={i}>{obs}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">暂未登记可推翻观察</p>
          )}
          {showSeparateNextCheck && (
            <p className="discSupport">
              <b>下一次查</b> · {item.falsification.nextCheck}
            </p>
          )}
        </section>

        <section className="discSection" aria-label="停止条件">
          <h2>停止条件</h2>
          {item.stopConditions.length > 0 ? (
            <ul className="discBullets">
              {item.stopConditions.map((cond: string, i: number) => (
                <li key={i}>{cond}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">暂未登记停止条件</p>
          )}
        </section>

        <section className="discSection" aria-label="与现有方向关系">
          <h2>与现有方向关系</h2>
          {item.directions.linked.length > 0 ? (
            <>
              <p className="discSupport">
                <b>关联依据</b> · {item.directions.linkBasis}
              </p>
              <div>
                {item.directions.linked.map((d: Attributes) => (
                  <a data-mm-label={d.title || d.code} key={d.code} href={d.href} className="discDirLink">
                    {d.code}
                    {d.title ? ' · ' + d.title : ''} <ArrowUpRight size={14} />
                  </a>
                ))}
              </div>
              {item.directions.retiredWarnings.map((w: Attributes, i: number) => (
                <div className="discWarn" key={i}>
                  <b>{w.direction} 退役路径提醒</b> · {w.warning}
                </div>
              ))}
            </>
          ) : (
            <p className="muted">暂未关联既有方向 · 不强挂旧方向 · 不自动新建</p>
          )}
        </section>

        <section className="discSection" aria-label="历史版本与交接记录">
          <h2>历史版本</h2>
          <ul className="discHistory">
            {item.history.map((h: Attributes) => (
              <li key={h.version}>
                {h.version === item.version ? (
                  <b>第 {h.version} 版 · 当前查看</b>
                ) : (
                  <a
                    data-mm-label={'第' + h.version + '版'}
                    href={h.version === item.latestVersion ? selfHref : `${selfHref}?v=${h.version}`}
                  >
                    第 {h.version} 版
                  </a>
                )}
                {' · '}
                {h.savedAt || '时间未记'}
                {' · '}
                {h.decisionZh}
                {' · '}
                {h.statusZh}
                {h.nextReview ? ` · 复查 ${h.nextReview}` : ''}
                {h.reason && <div className="discNote">{h.reason}</div>}
              </li>
            ))}
          </ul>
          {item.handoffEvents.length > 0 && (
            <details className="laterIssues" style={{ marginTop: 14 }}>
              <summary data-mm-label={'交接记录 ·' + item.handoffEvents.length + '条'}>
                交接记录 · {item.handoffEvents.length} 条
              </summary>
              <div style={{ display: 'block', marginTop: 8 }}>
                {item.handoffEvents.map((ev: Attributes, i: number) => (
                  <div key={i} style={{ padding: '6px 0', borderBottom: '1px solid var(--stroke)' }}>
                    <b>{ev.actionZh}</b>
                    {ev.at ? ' · ' + ev.at : ''}
                    {ev.reason && <div style={{ color: 'var(--ink)' }}>{ev.reason}</div>}
                    {ev.reframedQuestion && (
                      <div style={{ color: 'var(--soft)' }}>改题 · {ev.reframedQuestion}</div>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>

        <details className="discRaw">
          <summary data-mm-label="原始编号与路径">原始编号与路径</summary>
          <table>
            <thead>
              <tr>
                <th>引用编号</th>
                <th>原件相对路径</th>
                <th>行号</th>
                <th>核对状态</th>
                <th>摘要前 12 位</th>
              </tr>
            </thead>
            <tbody>
              {item.raw.evidenceRefs.map((r: Attributes, i: number) => (
                <tr key={r.ref_id + '-' + i}>
                  <td>
                    <code>{r.ref_id}</code>
                  </td>
                  <td>
                    <code>{r.path || '非允许路径已隐藏'}</code>
                  </td>
                  <td>{formatLines(r.line_start, r.line_end) || '—'}</td>
                  <td>
                    <code>{r.status}</code>
                  </td>
                  <td>
                    <code>{r.recorded_sha256 ? r.recorded_sha256.slice(0, 12) : '—'}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <pre>
            {JSON.stringify(
              { ...item.raw, nextCheck: item.falsification.nextCheck, reason: item.reason },
              null,
              2,
            )}
          </pre>
        </details>
      </article>
    </Section>
  )
}
