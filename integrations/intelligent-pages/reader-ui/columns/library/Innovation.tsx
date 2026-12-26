// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
import { recent } from '../../ui/client/data'
import { readQuery } from '../../ui/runtime/client-query'
import type { Attributes } from '../../ui/client/types'
import { route } from '../../shared/catalog.js'

const labels: Record<string, string> = {
  accepted: '已通过',
  empty: '无新增材料',
  pending: '编选中',
  failed: '编选失败',
  interrupted: '调用中断',
  rejected: '引用或结构未通过',
  no_pick: '本批没有入选题',
  quota: '额度或冷却限制',
  busy: '日报优先，暂缓编选',
  no_auth: '未配置模型',
  bad_batch: '通过版损坏',
}

export function InnovationStatus({ full = false }: { full?: boolean }) {
  const { index, run } = readQuery<Attributes>('columnLibrary.innovation')
  const version = index?.versions?.[run?.day]
  const synced = !!version && version === run?.version
  return (
    <div className="notice">
      <b>
        <a data-mm-label="创新侧写" href="/library/innovation">
          创新侧写 ↗
        </a>
      </b>
      　{run ? run.day + ' 采集 · ' + (labels[run.state] || '待检查') : '等待首次编选'}
      {synced ? ' · ' + run.count + ' 题已入站' : index?.latest ? ' · 最近收录 ' + index.latest : ' · 暂无收录'}
      {full && run && (
        <>
          <p>
            候选 {run.inputs || 0} 份 · 模型调用 {run.calls} 次 · 通过版 {run.version || '无'} · 当日收录版{' '}
            {version || '无'}
          </p>
          {index?.skipped?.length > 0 && <p>未通过原件校验的批次　{index.skipped.join('、')}</p>}
        </>
      )}
    </div>
  )
}

export function InnovationPreview() {
  const [x] = recent('innovation', 1)
  return (
    <aside className="innovationPreview">
      <a data-mm-label="创新侧写" href="/library/innovation">
        创新侧写 ↗
      </a>
      {x ? (
        <a data-mm-label={x.title} href={route(x.id)}>
          <small>
            {x.day}　{x.grp}
          </small>
          {x.title}
        </a>
      ) : (
        <span>暂时没有通过核读的选题</span>
      )}
    </aside>
  )
}
