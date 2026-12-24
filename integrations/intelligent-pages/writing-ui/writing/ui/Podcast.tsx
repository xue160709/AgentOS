import { useEffect, useState } from 'react'
import { Headphones } from 'lucide-react'
import { message, type Document } from '../contract'
import { desktop } from './client'
import { Button } from './Controls'

type Recording = Extract<Document, { audio: string }>
const chunkBytes = 512 * 1024

export function Podcast({ doc, name }: { doc: Recording; name?: string }) {
  const [source, setSource] = useState('')
  const [loaded, setLoaded] = useState(0)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const api = desktop()
    let active = true
    let url = ''
    async function load() {
      if (!Number.isSafeInteger(doc.size) || doc.size <= 0) throw Error('音频文件为空或不可用。')
      const chunks: BlobPart[] = []
      let offset = 0
      while (active && offset < doc.size) {
        const chunk = await api.audio(doc.id, offset, Math.min(chunkBytes, doc.size - offset))
        if (!active) return
        const bytes = Uint8Array.from(atob(chunk.base64), c => c.charCodeAt(0))
        if (!bytes.length || chunk.size !== doc.size || chunk.offset !== offset || offset + bytes.length > doc.size)
          throw Error('音频文件有变化，请刷新资料库。')
        chunks.push(bytes)
        offset += bytes.byteLength
        setLoaded(offset)
      }
      if (!active) return
      url = URL.createObjectURL(new Blob(chunks, { type: doc.mime }))
      setSource(url)
    }
    setSource('')
    setLoaded(0)
    setError('')
    void load().catch(e => { if (active) setError(message(e)) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [doc, retry])
  return <div className="wr-player">
    <Headphones aria-hidden size={28} />
    <h2>{name}</h2>
    {error ? <>
      <p role="alert">{error}</p>
      <Button label="重新加载音频" caption="重新加载" onClick={() => setRetry(n => n + 1)} />
    </> : source
      ? <audio controls aria-label="音频播放" data-mm-label="音频播放" src={source} preload="metadata"
        onError={() => setError('音频文件无法播放，请检查格式或重新读取。')} />
      : <progress aria-label="正在加载音频" max={doc.size} value={loaded} />}
  </div>
}
