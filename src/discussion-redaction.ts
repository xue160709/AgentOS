// Recognize explicit fields without treating "token usage" or "token budget"
// as credentials. Match the full value, including escaped quotes and punctuation,
// before choosing the head/tail of an excerpt. An unclosed quote runs to the end.
const fieldName = /\b(?:[\w-]{1,64}[_-])?(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret|authorization|bearer|token)\b|密码|口令|密钥|令牌/
const field = '(?:' + fieldName.source + ')' + /["']?\s*[:=：]\s*(?:(?:basic|bearer)\s+)?/.source
const scheme = /\b(?:authorization[ \t]+(?:basic|bearer)|bearer|api[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret)\b[ \t]+/
const bareToken = /\btoken[ \t]+(?=["'\x60]|(?=\S{5})(?=\S*[a-z])\S*[\d_+/=-])/
const value = /"(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?|\x60(?:\\[\s\S]|[^\x60\\])*\x60?|\S+/
const credentials = new RegExp(
  '(?:' + [field, scheme.source, bareToken.source].join('|') + ')(?:' + value.source + ')',
  'gi',
)

export function redact(text: string) {
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, '[hidden]')
    .replace(/\b(?:proxy-)?authorization[ \t]*:[ \t]*[^\r\n]*/gi, '[hidden]')
    .replace(credentials, '[hidden]')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AIza|xox[baprs]-)[\w-]{10,}/g, '[hidden]')
    .replace(/(["'])(?:file:\/\/)?(?:\/(?:Users|home|private|Volumes|var|tmp)\/|[a-z]:\\Users\\)[^\r\n]*?\1/gi, '[local path]')
    .replace(/(?:\/(?:Users|home|private|Volumes|var|tmp)\/|[a-z]:\\Users\\)[^\s"'，。]+/gi, '[local path]')
}
