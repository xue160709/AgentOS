import { useLayoutEffect, useRef, useState } from 'react'
import { useResolved, verifyPin } from '../../agentos/ui/links/client'
import {
  bindDocument,
  setMaterial,
  sourcesFor,
  updateShelf,
  useShelf,
  useShelfWarning,
} from '../../agentos/ui/links/store'
import {
  kindOf,
  missingLabels,
  pinKey,
  samePin,
  type DocumentInfo,
  type Passage,
  type Pin,
} from '../../agentos/ui/links/types'
import { Button } from './Controls'
import { citationUrl } from '../../hci/citations'
import { verifiedSourcePath } from './sourcePath'

function options(pin: Pin, passages?: Passage[]) {
  if (pin.kind === 'note') {
    return (passages ?? []).map((p) => ({
      label: p.label,
      text:
        p.label === '书中原文'
          ? '「' +
            p.text +
            '」——' +
            (p.by || '') +
            '《' +
            pin.title +
            '》' +
            (p.chapter && p.chapter !== '书摘' ? '，' + p.chapter : '')
          : '读《' + pin.title + '》时的个人想法：' + p.text,
    }))
  }
  return [
    {
      label: pin.kind === 'quote' ? '金句与标注' : '标题与来源',
      text: pin.title + '（' + [kindOf(pin), pin.day].filter(Boolean).join('，') + '）',
    },
  ]
}

export function MaterialList({
  doc,
  insert,
  navigate,
  disabled,
}: {
  doc: DocumentInfo
  insert: (pin: Pin, text: string, href?: string, end?: boolean) => void
  navigate: (path: string) => void
  disabled: boolean
}) {
  const shelf = useShelf()
  const warning = useShelfWarning()
  const used = sourcesFor(shelf, doc.id)
  const materials = shelf.materials
  const pins = [...materials, ...used.filter((p) => !materials.some((m) => samePin(m, p)))]
  const { result, failed, retry } = useResolved(pins)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(0)
  useLayoutEffect(
    () => () => {
      active.current++
    },
    [doc.id],
  )
  async function checked(pin: Pin, run: (path: string) => void) {
    const token = ++active.current
    setBusy(true)
    setError('')
    try {
      const result = await verifyPin(pin)
      const path = verifiedSourcePath(pin, result)
      if (!path) throw Error()
      if (token === active.current) run(path)
    } catch {
      if (token === active.current) {
        setError('资料发生变化或暂时无法核对，已停止操作。')
        retry()
      }
    } finally {
      if (token === active.current) setBusy(false)
    }
  }
  return (
    <>
      {warning && <p role="alert">{warning}</p>}
      {error && <p role="alert">{error}</p>}
      {failed && (
        <p role="status">
          暂时无法核对材料。
          <Button label="重新核对" onClick={retry}>
            重试
          </Button>
        </p>
      )}
      {!pins.length && (
        <p>
          在选题、阅读或研究详情中点「加入写作素材」。
          <Button label="去书桌" onClick={() => navigate('/desk?view=saved')}>
            去书桌 →
          </Button>
        </p>
      )}
      {!!pins.length && (
        <p>参考只在本机记录。插入会把下方文字写入正文，导出或发布前请核对原文、归属和私人内容。</p>
      )}
      {pins.map((pin, i) => {
        const r = result?.[i]
        const available = !!(r && verifiedSourcePath(pin, r))
        const queued = i < materials.length
        const href = pin.space === 'paper' ? citationUrl(pin.id) : undefined
        const bound = shelf.uses.some((u) => u.doc.id === doc.id && !u.marker && samePin(u.pin, pin))
        const cited = shelf.uses.some((u) => u.doc.id === doc.id && u.marker && samePin(u.pin, pin))
        return (
          <section key={pinKey(pin)} className="wr-citation wr-material">
            <strong>{pin.title}</strong>
            <p>
              {kindOf(pin)} {pin.day} {bound && ' · 本文参考'} {cited && ' · 正文已引用'}
            </p>
            {!r && !failed && <small>核对中…</small>}
            {r && !available && (
              <p role="alert">
                {missingLabels[r.status as keyof typeof missingLabels] || '暂时无法核对来源'}，保留旧记录，暂停插入。
              </p>
            )}
            {available && r?.status === 'moved' && <p>原编号已变，已按相同内容定位。</p>}
            <footer>
              {queued && (
                <Button
                  label={'移出素材 ' + pin.title} disabled={busy}
                  onClick={() => void updateShelf(setMaterial(pin, false))}
                >
                  移出素材
                </Button>
              )}
              {bound ? (
                <Button
                  label={'取消参考 ' + pin.title} disabled={busy}
                  onClick={() => void updateShelf(bindDocument(doc, pin, false))}
                >
                  取消参考
                </Button>
              ) : (
                available && (
                  <Button
                    label={'设为本文参考 ' + pin.title}
                    disabled={busy}
                    onClick={() => void checked(pin, () => void updateShelf(bindDocument(doc, pin, true)))}
                  >
                    设为本文参考
                  </Button>
                )
              )}
              {available && (
                <Button
                  label={'查看来源 ' + pin.title}
                  disabled={busy}
                  onClick={() => void checked(pin, navigate)}
                >
                  查看来源
                </Button>
              )}
            </footer>
            {queued && available &&
              r?.pin &&
              options(r.pin, r.passages).map((choice, j) => (
                <div key={j}>
                  <p>{choice.text}</p>
                  <footer>
                    <Button label={'在文末插入' + choice.label} disabled={disabled || busy}
                      onClick={() => void checked(pin, () => insert(pin, choice.text, href, true))}>
                      在文末插入
                    </Button>
                    <Button
                      className="wr-primary"
                      label={'插入' + choice.label}
                      disabled={disabled || busy}
                      onClick={() => void checked(pin, () => insert(pin, choice.text, href))}
                    >
                      插入{choice.label}
                    </Button>
                  </footer>
                </div>
              ))}
          </section>
        )
      })}
    </>
  )
}
