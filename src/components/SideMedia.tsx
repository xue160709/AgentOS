import { useVoiceState, useWorkspaceVoice, voiceEdit, voicePlan } from '../multimodal/workspace-voice'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import type { Media } from '../workspace-media'
import { SideBrowser } from './SideBrowser'

export function SideMedia({
  id,
  onLease,
  media,
  project,
  partition,
  visible,
}: {
  id: string
  onLease: (id: string, url: string) => void
  media: Media & { folder?: string }
  project: string
  partition: string
  visible: boolean
}) {
  const { locale } = useI18n()
  const zh = locale === 'zh'
  const [url, setUrl] = useState(media.remote ? media.source : '')
  const [failure, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const player = useRef<HTMLMediaElement | null>(null)
  useEffect(() => {
    if (media.remote) return
    const bridge = window.workspaceMedia
    if (!bridge) {
      fail(true)
      return
    }
    let disposed = false
    let lease = ''
    bridge
      .open(project, media.source, media.folder)
      .then((result) => {
        if (disposed) bridge.release(result)
        else {
          lease = result
          onLease(id, result)
          setUrl(result)
        }
      })
      .catch(() => {
        if (!disposed) fail(true)
      })
    return () => {
      disposed = true
      if (lease) bridge.release(lease)
    }
  }, [id, onLease, media, project, attempt])
  useEffect(() => {
    if (!visible) player.current?.pause()
  }, [visible])
  const retryMedia = () => {
    fail(false)
    if (!media.remote) setUrl('')
    retry(n => n + 1)
  }
  const current = useVoiceState({ attempt, visible, failure })
  const matchesKind = (kind: string) => media.kind === (kind === '视频' ? 'video' : 'audio')
  useWorkspaceVoice(visible && [id, project, media.source, media.folder, failure, attempt], {
    playMedia: ([kind]) => {
      const el = player.current
      if (!el || !matchesKind(kind) || failure) return
      return voicePlan(id, async () => {
        await el.play()
        return current.current.visible && !el.paused && !el.error
      })
    },
    retryMedia: ([kind]) => failure && matchesKind(kind) && voiceEdit([id, attempt], retryMedia,
      () => current.current.attempt > attempt && !current.current.failure && current.current.visible),
  })
  if (failure)
    return (
      <div className="side-media-state" role="alert">
        {zh
          ? '无法预览，请检查文件位置、访问权限或格式。'
          : 'Cannot preview. Check the file, permissions or format.'}
        <button
          data-mm-label={zh ? '重试' : 'Retry'}
          onClick={retryMedia}
        >
          {zh ? '重试' : 'Retry'}
        </button>
      </div>
    )
  if (!url)
    return (
      <div className="side-media-state" role="status">
        {zh ? '正在打开…' : 'Opening…'}
      </div>
    )
  if (media.remote && (media.kind === 'html' || media.kind === 'pdf'))
    return <SideBrowser initialUrl={url} partition={partition} title={() => {}} />
  const props = {
    src: url,
    controls: true,
    preload: 'metadata',
    autoPlay: false,
    ref: (el: HTMLMediaElement | null) => {
      player.current = el
    },
    onError: () => fail(true),
  }
  return (
    <div className={'side-media ' + media.kind}>
      {media.kind === 'html' ? (
        <iframe sandbox="allow-scripts" title={media.title} src={url} />
      ) : media.kind === 'pdf' ? (
        <embed title={media.title} type="application/pdf" src={url} />
      ) : media.kind === 'video' ? (
        <video {...props} playsInline />
      ) : (
        <>
          <strong>{media.title}</strong>
          <audio {...props} />
        </>
      )}
    </div>
  )
}
