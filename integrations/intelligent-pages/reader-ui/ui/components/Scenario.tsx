import type { Attributes } from '../client/types'
import { useState } from 'react'
import { compareHandoff } from '../model/Handoff'

const number = (n: number) => n.toLocaleString('en-US')
export function ReadCost({ rows }: { rows: Attributes[] }) {
  const [checked, setChecked] = useState<string[]>([])
  const [inc, setInc] = useState(true)
  const sample = rows.filter((r) => inc || !r.failed)
  const { base, extra, total, delta, rate, ceiling, guaranteed } = compareHandoff(sample, checked)
  return (
    <section className="r-scenario">
      <div className="r-heading">
        <h3>补读几次，优势会消失？</h3>
        {rows.some((r) => r.failed) && (
          <label>
            <input
              data-mm-label="含失败尝试"
              type="checkbox"
              checked={inc}
              onChange={(e) => setInc(e.target.checked)}
            />{' '}
            含失败尝试
          </label>
        )}
      </div>
      <p className="r-quiet">
        先给主笔每条的编号、标题和事实首句。勾选一次备料，补上该次七日窗口内的持续线、未来观察和其他条目。这里只测文字量。
      </p>
      <div className="r-presets">
        <button data-mm-label="只看首句" type="button" onClick={() => setChecked([])}>
          只看首句
        </button>
        <button
          data-mm-label="补读最近两次"
          type="button"
          onClick={() => setChecked(sample.slice(-2).map((x) => x.key))}
        >
          补读最近两次
        </button>
        <button data-mm-label="全部补读" type="button" onClick={() => setChecked(sample.map((x) => x.key))}>
          全部补读
        </button>
      </div>
      <fieldset className="r-checks">
        <legend>选择需要补读的批次</legend>
        {sample.map((r) => (
          <label key={r.key}>
            <input
              data-mm-label={r.label}
              type="checkbox"
              checked={checked.includes(r.key)}
              onChange={(e) =>
                setChecked((old) => (e.target.checked ? [...old, r.key] : old.filter((x) => x !== r.key)))
              }
            />
            <span>
              {r.label}
              <small>+{number(r.extra)} B</small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="r-sum" aria-live="polite">
        <div>
          原摘要 {number(base)} B · 当前 {number(total)} B<br />
          其中补读 {number(extra)} B
        </div>
        <strong className={delta < 0 ? 'over' : ''}>
          {delta === 0 ? '一样长' : (delta > 0 ? '少 ' : '多 ') + rate + '%'}
        </strong>
      </div>
      <div className="r-scale" aria-hidden="true">
        <i style={{ width: (100 * total) / Math.max(base, total) + '%' }} />
        <b style={{ left: (100 * base) / Math.max(base, total) + '%' }} />
      </div>
      <p className="r-quiet">
        竖线是原摘要总长度。
        {ceiling === guaranteed
          ? '在本组 ' + sample.length + ' 次里，最多补读 ' + ceiling + ' 次仍更短。'
          : '在本组 ' +
            sample.length +
            ' 次里，补读 ' +
            guaranteed +
            ' 次仍更短，最多能补读 ' +
            ceiling +
            ' 次，取决于选哪一期。'}
        额外查询和阅读原文另计，无法据此推断查重质量或实际模型费用。
      </p>
    </section>
  )
}
