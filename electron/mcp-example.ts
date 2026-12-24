import { MCP_PRESETS } from '../src/mcp-connections'
import type { McpExampleItem } from '../src/desktop-types'
import { McpFailure } from './mcp-client'

function clean(input: unknown, max = 180) {
  if (typeof input !== 'string') return ''
  const text = input
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? text.slice(0, max) + '…' : text
}

function link(value: unknown, host: string) {
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      url.host === host &&
      !url.username &&
      !url.password &&
      !url.search &&
      url.href.length <= 1000
    )
      return url.href
  } catch {
    /* 不展示无效地址 */
  }
}

// 展示少量真实结果。只取白名单字段和相应官方文档链接，服务响应一律作为纯文本处理。
export function exampleItems(preset: string, raw: string): McpExampleItem[] {
  const text = raw.slice(0, 512000)
  let items: McpExampleItem[] = []
  try {
    switch (preset) {
      case 'learn': {
        const lines = text
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
        const title = clean(lines[0])
        const how = lines.findIndex((line) => /^## (如何激活|激活|How to activate)/i.test(line))
        const description = how >= 0 ? lines[how + 1] : lines[1]
        items = [
          {
            title,
            detail: clean(description),
            url: link(MCP_PRESETS.find((p) => p.key === 'learn')?.demo?.input.url, 'learn.microsoft.com'),
          },
        ]
        break
      }
      case 'deepwiki': {
        items = text
          .split('\n')
          .filter((row) => /^- /.test(row))
          .slice(0, 6)
          .map((row) => ({ title: clean(row.slice(2)) }))
        break
      }
      case 'aws': {
        const data = JSON.parse(text)
        items = data.content.result
          .slice(0, 6)
          .map((row: Record<string, unknown>) => ({ title: clean(row.region_long_name), detail: clean(row.region_id) }))
        break
      }
      case 'cloudflare': {
        items = Array.from(text.matchAll(/<result>([\s\S]*?)<\/result>/gi))
          .slice(0, 3)
          .map(([, row]) => ({
            title: clean(row.match(/<title>(.*?)<\/title>/i)?.[1]),
            detail: clean(
              row.match(/description:\s*([^\n]+)/i)?.[1] ?? row.match(/<text>([\s\S]*?)<\/text>/i)?.[1],
              145,
            ),
            url: link(row.match(/<url>(.*?)<\/url>/i)?.[1], 'developers.cloudflare.com'),
          }))
        break
      }
    }
  } catch {
    /* 服务返回结构改变时不展示原始协议数据 */
  }
  const result = items.filter((row) => row.title)
  if (!result.length) throw new McpFailure('protocol')
  return result
}
