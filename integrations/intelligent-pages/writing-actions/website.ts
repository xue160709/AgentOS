import { createHash } from 'node:crypto'
import type { Definition, Image, Nodes } from 'mdast'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { buildBlogFileName, ensureDateFrontmatter } from './blog-name'
import { ActionError, controls, protectedName, record, type Website } from './config'
import { digest, imageFormat, MAX_UPLOAD } from './media'
import type { Request } from './transport'
import type { ArticleRef, SourceArticle, WritingActionOptions } from './types'

export const CATEGORIES = ['AI', 'AI Coding', 'HCI', '反思', '开源'] as const
const markdownParser = unified().use(remarkParse).use(remarkFrontmatter).use(remarkGfm)

// Use positions from the Markdown tree. An identical example in a code fence
// or a title must not be rewritten when an actual image changes location.
function imageLocations(text: string) {
  const images: (Image | Definition)[] = []
  const references = new Set<string>()
  const definitions = new Map<string, Definition>()
  function visit(node: Nodes) {
    if (node.type === 'html' && /<(?:script|iframe|object|embed|form|style|img|link|meta|svg)\b|on[a-z]+\s*=|javascript:/i.test(node.value)) {
      throw new ActionError('正文包含可执行内容或原始 HTML 图片，请改用标准 Markdown。')
    }
    if ((node.type === 'link' || node.type === 'definition') && /^(?:javascript|file|data|vbscript):/i.test(node.url.trim())) {
      throw new ActionError('正文包含不支持的链接。')
    }
    if (node.type === 'image') images.push(node)
    if (node.type === 'imageReference') references.add(node.identifier)
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
    if ('children' in node) node.children.forEach(visit)
  }
  visit(markdownParser.parse(text))
  for (const id of references) {
    const node = definitions.get(id)
    if (node) images.push(node)
  }
  return images.flatMap(node => {
    const href = node.url
    if (/^https?:\/\//i.test(href)) return [] // A reference only. Never fetch a document URL.
    const source = decodeURIComponent(href)
    if (!source || /^[/\\]/.test(source) || /[:\\\r\n?#]/.test(source) || source.split('/').includes('..') ||
        controls.test(source) || protectedName(source)) throw new ActionError('仅支持文章目录内的相对图片和网络图片链接。')
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start == null || end == null) throw new ActionError('无法定位本地图片。')
    const raw = text.slice(start, end)
    const delimiter = node.type === 'image' ? '](' : ']:'
    const index = raw.indexOf(href, raw.indexOf(delimiter) + delimiter.length)
    if (index < 0) throw new ActionError('请使用标准 Markdown 相对图片路径。')
    return [{ start: start + index, href }]
  }).sort((a, b) => b.start - a.start)
}

export function siteLabel(site: Website) {
  return 'https://github.com/' + site.repository + ' · ' + site.branch
}

export async function prepareArticle(
  ref: ArticleRef, article: SourceArticle, category: unknown, site: Website,
  resolveImage: WritingActionOptions['resolveImage'], check: () => void, fallback: Date,
) {
  if (!CATEGORIES.some(name => name === category)) throw new ActionError('请选择有效的官网分类。')
  if (article.text.length > 64000) throw new ActionError('待发送正文超过 64,000 字，请分篇处理。')
  const { fileName, date } = buildBlogFileName(article.path, article.text, fallback)
  if (Buffer.byteLength(fileName) > 255 || /[\\/:*?"<>|%\r\n]/.test(fileName) || controls.test(fileName) || protectedName(fileName)) {
    throw new ActionError('博客文件名不安全或过长，请修改标题和文件名。')
  }
  const target = 'public/blogs/' + category + '/' + fileName
  const paths = new Map<string, Buffer>()
  const sources = new Map<string, string>()
  let bytes = 0
  let markdown = article.text
  for (const { start, href } of imageLocations(markdown)) {
    if (!resolveImage) throw new ActionError('当前宿主未接入文章图片，请先检查图片服务。')
    let path = sources.get(href)
    if (!path) {
      check()
      const image = await resolveImage(ref, href)
      if (protectedName(image.file)) throw new ActionError('禁止发布受保护来源的图片。')
      const data = Buffer.from(image.bytes)
      const format = imageFormat(data)
      const name = digest(data).slice(0, 24) + '.' + (format === 'jpeg' ? 'jpg' : format)
      bytes += data.length
      if (sources.size >= 64 || bytes > MAX_UPLOAD) throw new ActionError('图片超过 64 张或合计超过 24 MB。')
      paths.set('public/attachments/' + name, data)
      path = '../../attachments/' + name
      sources.set(href, path)
    }
    markdown = markdown.slice(0, start) + path + markdown.slice(start + href.length)
  }
  const fullText = ensureDateFrontmatter(markdown, date)
  if (fullText.length > 64000) throw new ActionError('待发送正文超过 64,000 字，请分篇处理。')
  const detail = [
    siteLabel(site) + ' · 使用 https://api.github.com/graphql',
    '只更新以下文件。提交到目标分支后，网站是否上线取决于部署结果。',
    target, ...Array.from(paths, ([file, data]) => file + ' · ' + data.length + ' 字节'),
    '', fullText,
  ].join('\n')
  paths.set(target, Buffer.from(fullText))
  return { detail, paths, target, fileName, site }
}

const oid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
const receiptError = '未取得 GitHub 提交回执。请先核对目标分支，避免重复提交。'

/** GitHub's expectedHeadOid provides an atomic branch check. No local Git, hooks, or shell. */
export async function sendArticle(
  candidate: Awaited<ReturnType<typeof prepareArticle>>, request: Request, beforeCommit: (overwrite: boolean) => Promise<void>,
) {
  const { site, fileName, paths, target } = candidate
  const [owner, name] = site.repository.split('/')
  const graphql = async (query: string, variables: Record<string, unknown>) => {
    const result = await request(new URL('https://api.github.com/graphql'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + site.token, 'User-Agent': 'AgentOS-Writing' },
      body: JSON.stringify({ query, variables }),
    })
    if (result.errors || !record(result.data)) throw new ActionError('GitHub 未确认操作成功，请检查仓库权限、分支变更和提交记录。')
    return result.data
  }
  const files = [...paths.keys()]
  const declarations = files.map((_, i) => '$path' + i + ':String!').join(',')
  const existing = files.map((_, i) => 'item' + i + ':object(expression:$path' + i + '){__typename oid}').join(' ')
  const variables = Object.fromEntries(files.map((file, i) => ['path' + i, 'refs/heads/' + site.branch + ':' + file]))
  const query = 'query Snapshot($owner:String!,$name:String!,$ref:String!,' + declarations + '){' +
    'repository(owner:$owner,name:$name){nameWithOwner ref(qualifiedName:$ref){target{oid}} ' + existing + '}}'
  const { repository } = await graphql(query, { owner, name, ref: 'refs/heads/' + site.branch, ...variables })
  if (!record(repository) || typeof repository.nameWithOwner !== 'string' ||
    repository.nameWithOwner.toLowerCase() !== site.repository.toLowerCase() || !record(repository.ref) ||
    !record(repository.ref.target) || !oid(repository.ref.target.oid)) throw new ActionError('目标仓库或分支不存在、已迁移或无访问权限。')
  const expectedHeadOid = repository.ref.target.oid
  const additions: { path: string; contents: string }[] = []
  let overwrite = false
  for (const [index, path] of files.entries()) {
    const data = paths.get(path)!
    const remote = repository['item' + index]
    if (remote !== null) {
      if (!record(remote) || remote.__typename !== 'Blob' || !oid(remote.oid)) throw new ActionError('目标文件信息无效，请检查站点仓库。')
      const local = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex')
      if (remote.oid === local) continue
      if (path !== target) throw new ActionError('站点存在不同内容的同名图片，已停止。')
      overwrite = true
    }
    additions.push({ path, contents: data.toString('base64') })
  }
  if (!additions.length) throw new ActionError('目标文章与图片没有变化，未创建新的提交。')
  await beforeCommit(overwrite)
  const mutation = 'mutation Publish($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid url}}}'
  const { createCommitOnBranch } = await graphql(mutation, {
    input: { branch: { repositoryNameWithOwner: site.repository, branchName: site.branch }, expectedHeadOid,
      fileChanges: { additions }, message: { headline: 'docs: publish ' + fileName } },
  })
  if (!record(createCommitOnBranch) || !record(createCommitOnBranch.commit)) throw new ActionError(receiptError)
  const { oid: commit, url } = createCommitOnBranch.commit
  if (!oid(commit) || commit === expectedHeadOid || typeof url !== 'string' ||
      url.toLowerCase() !== 'https://github.com/' + site.repository.toLowerCase() + '/commit/' + commit) throw new ActionError(receiptError)
  return { fileName, commit }
}
