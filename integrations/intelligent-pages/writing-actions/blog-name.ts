import path from 'node:path'

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function formatBlogTimestamp(date: Date) {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}${pad2(date.getHours())}${pad2(date.getMinutes())}`
}

function formatFrontmatterDate(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:00`
}

function extractH1Title(markdown: string, fallback: string) {
  const match = markdown.match(/^#\s+(.+)$/m)
  const title = match?.[1]
    ?.trim()
    .replace(/\s+#+\s*$/, '')
    .trim()
  return title || fallback
}

function sanitizeBlogFileBase(title: string) {
  return title
    .replace(/[\/\\?%*:|"<>]/g, '')
    .replace(/[“”‘’"'`]/g, '')
    .replace(/\s+/g, '')
    .replace(/&/g, '')
    .slice(0, 80)
}

function parseExistingBracketTimestamp(fileName: string): Date | null {
  const match = fileName.match(/^\[(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})]/)
  if (!match) return null
  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
  )
  return Number.isNaN(date.getTime()) ? null : date
}

function parseFrontmatterDate(markdown: string): Date | null {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return null
  const dateLine = match[1].match(/^date:\s*(.+)$/m)
  if (!dateLine) return null
  const raw = dateLine[1].trim().replace(/^["']|["']$/g, '')
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function stripFrontmatter(markdown: string): { frontmatter: string | null; body: string } {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return { frontmatter: null, body: markdown }
  return { frontmatter: match[1], body: markdown.slice(match[0].length) }
}

export function ensureDateFrontmatter(markdown: string, date: Date): string {
  const dateValue = formatFrontmatterDate(date)
  const { frontmatter, body } = stripFrontmatter(markdown)
  if (frontmatter === null) {
    return `---\ndate: ${dateValue}\n---\n${body.replace(/^\r?\n/, '')}`
  }
  if (/^date:\s*/m.test(frontmatter)) {
    const nextFrontmatter = frontmatter.replace(/^date:\s*.+$/m, `date: ${dateValue}`)
    return `---\n${nextFrontmatter}\n---\n${body.replace(/^\r?\n/, '')}`
  }
  return `---\ndate: ${dateValue}\n${frontmatter}\n---\n${body.replace(/^\r?\n/, '')}`
}

export function buildBlogFileName(sourceAbsolutePath: string, markdown: string, fallback = new Date()): { fileName: string; date: Date } {
  const sourceBase = path.basename(sourceAbsolutePath)
  const sourceStamp = parseExistingBracketTimestamp(sourceBase)
  const frontmatterDate = parseFrontmatterDate(markdown)
  const date = sourceStamp ?? frontmatterDate ?? fallback

  if (/^\[\d{12}\].+\.md$/i.test(sourceBase)) {
    return { fileName: sourceBase, date: sourceStamp ?? date }
  }

  const title = extractH1Title(markdown, sourceBase.replace(/\.md$/i, ''))
  const safeTitle = sanitizeBlogFileBase(title) || 'untitled'
  return { fileName: `[${formatBlogTimestamp(date)}]${safeTitle}.md`, date }
}
