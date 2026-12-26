import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { devNull } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import type { AppRunContext, ServicePlan } from '../../src/project-app/extensions'
import { resolveCliExecutablePath } from '../agent-backends/cli-env'
import { buildAllowedRuntimeEnv, RuntimeChildProcess, terminateProcessTree } from '../local-app-runtime/child-process'
import type { ServiceFiles } from './service-files'

type Command = { executable: string; cwd: string; args: string[]; env?: Record<string, string>; diagnostic?: ReturnType<typeof pythonDiagnostic> }
const win = process.platform === 'win32'

async function safeFile(directory: string, relative: string) {
  const file = resolve(directory, relative)
  if (!file.startsWith(directory + sep) || await realpath(file) !== file) throw new Error('服务文件路径无效')
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1) throw new Error('服务文件无效')
  return file
}

function executable(name: string) {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(name)) throw new Error('需要可执行程序名')
  const path = resolveCliExecutablePath(name).path
  if (!path) throw new Error('未找到本机程序 ' + name + '，请先安装后重试')
  return path
}

// 只保留日志尾部用于分类。提示里的名字必须来自已批准的导入语句或锁定清单，
// 绝不转发 traceback、安装器整行输出、下载地址、版本后缀和环境变量。
export function pythonDiagnostic(stage: 'venv' | 'install' | 'check' | 'entry', source = '') {
  const names = new Map<string, string>()
  const canonical = (name: string) => stage === 'entry' ? name : name.toLowerCase().replace(/[-_.]+/g, '-')
  const pattern = stage === 'entry'
    ? /^[ \t]*(?:from|import)[ \t]+([A-Za-z_][\w]{0,63})(?=[\s.,;]|$)/gm
    : /^([a-zA-Z0-9][\w.-]{0,63})==/gm
  for (const [, name] of source.matchAll(pattern)) {
    if (names.size >= 2048) break
    names.set(canonical(name), name)
  }
  const logs = { stdout: '', stderr: '' }
  const capture = (stream: 'stdout' | 'stderr', data: string) => {
    if (stream === 'stdout' && stage !== 'check') return
    logs[stream] = (logs[stream] + data.slice(-4096)).slice(-4096)
  }
  const hint = () => {
    const text = logs.stdout + '\n' + logs.stderr
    const label = (name?: string) => (name && names.get(canonical(name))) || ''
    const moduleName = (name: string) => label(name) ? ' ' + label(name) : ''
    if (stage === 'entry') {
      const missing = /^ModuleNotFoundError: No module named ['"]([\w]{1,64})(?:\.[\w.]+)?['"]/m.exec(text)
      if (missing) return '缺少 Python 模块' + moduleName(missing[1]) + '，请核对导入名与锁定依赖'
      const mismatch = /^ImportError: cannot import name [^\n]{1,128} from ['"]([\w]{1,64})(?:\.[\w.]+)?['"]/m.exec(text)
      if (mismatch) return 'Python 模块' + moduleName(mismatch[1]) + ' 导入失败，请核对版本和导出名称'
      return ''
    }
    if (stage === 'venv') {
      if (/ensurepip|No module named venv/i.test(text)) return '请检查 Python 的 venv 和 ensurepip 组件'
      return '请检查本机 Python 虚拟环境支持'
    }
    if (stage === 'check') {
      const issue = /^([\w.-]{1,64}) [^\s]+ (requires|has requirement) /m.exec(text)
      if (!issue) return '请核对锁定清单是否覆盖全部间接依赖'
      return label(issue[1]) + (issue[2] === 'requires' ? ' 缺少间接依赖，请在锁定清单补齐' : ' 依赖版本冲突，请核对全部锁定版本')
    }
    if (/DO NOT MATCH THE HASHES|HashMismatch/i.test(text)) {
      return label(/^[ \t]*([\w.-]{1,64})==/m.exec(text)?.[1]) + ' 校验失败，请核对锁定的 wheel 与哈希'
    }
    if (/ConnectionError|Connection refused|timed out|certificate verify failed|NameResolutionError/i.test(text)) {
      return '无法连接 Python 软件源，请检查网络和证书'
    }
    const wheel = /(?:No matching distribution found for|Could not find a version that satisfies the requirement) ([\w.-]{1,64})(?=[=\s]|$)/i.exec(text)
    if (wheel) return label(wheel[1]) + ' 没有可用的 wheel，请核对版本、平台与 Python 版本'
    if (/ResolutionImpossible|conflicting dependencies/i.test(text)) return '锁定依赖版本冲突，请核对重复条目'
    return '请检查 Python、锁定依赖和网络'
  }
  return { capture, hint }
}

async function prepare(cmd: Command, label: string, ctx: AppRunContext, diagnostic: ReturnType<typeof pythonDiagnostic>) {
  ctx.check()
  ctx.update({ progress: label })
  const child = RuntimeChildProcess.run({ ...cmd, onLine: diagnostic.capture })
  const exit = await child.awaitExit({ signal: ctx.signal, timeoutMs: 180_000 })
  ctx.check()
  if (exit.code !== 0) throw new Error(label + (exit.timedOut ? '超时' : '失败') + '，' + diagnostic.hint().trim())
}

// 仅接受明确固定的 wheel，禁止在安装阶段执行来源包的构建代码或递归解析未知依赖。
function requirementsLock(source: string) {
  const entries: string[] = []
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    if (!/^[a-zA-Z0-9][\w.-]*==[a-zA-Z0-9][\w.+!-]*(?:\s+--hash=sha256:[a-fA-F0-9]{64})*$/.test(line)) {
      throw new Error('Python 依赖清单第 ' + (index + 1) + ' 行需要锁定为 name==version，可附 --hash=sha256:…')
    }
    entries.push(line)
  }
  return entries.join('\n')
}

async function interpreter(cwd: string, cache: string, plan: ServicePlan, ctx: AppRunContext) {
  const lock = plan.requirements ? requirementsLock(await readFile(await safeFile(cwd, plan.requirements), 'utf8')) : ''
  const python = executable(win ? 'python' : 'python3')
  const binary = await stat(python)
  const key = createHash('sha256').update(JSON.stringify([python, binary.size, binary.mtimeMs, process.arch, lock])).digest('hex')
  const root = join(cache, 'venvs', plan.id)
  const marker = join(root, key + '.json')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if (await realpath(root) !== root) throw new Error('Python 缓存路径无效')
  const bin = (id: string) => join(root, id, win ? 'Scripts/python.exe' : 'bin/python')
  const known = await readFile(marker, 'utf8').catch(() => '')
  if (/^[0-9a-f-]{36}$/.test(known) && existsSync(bin(known))) return bin(known)

  // venv 入口脚本记录绝对路径，不能在完成后重命名目录；最后才写入可复用记号。
  const id = randomUUID()
  const venv = join(root, id)
  await mkdir(venv, { mode: 0o700 })
  try {
    await prepare({ cwd: root, executable: python, args: ['-I', '-m', 'venv', ...(!lock ? ['--without-pip'] : []), venv] },
      '准备 Python 虚拟环境', ctx, pythonDiagnostic('venv'))
    if (lock) {
      const file = join(venv, 'requirements.txt')
      await writeFile(file, lock, { mode: 0o600, flag: 'wx' })
      const pip = ['-I', '-m', 'pip', '--isolated', '--disable-pip-version-check', '--no-input']
      const command = { cwd: venv, executable: bin(id), env: { PIP_CONFIG_FILE: devNull } }
      await prepare({ ...command, args: [...pip, 'install', '--no-deps', '--only-binary=:all:', '--no-cache-dir',
        '--index-url', 'https://pypi.org/simple', '-r', file] }, '安装 Python 锁定依赖', ctx, pythonDiagnostic('install', lock))
      await prepare({ ...command, args: [...pip, 'check'] }, '检查已锁定的全部间接依赖', ctx, pythonDiagnostic('check', lock))
    }
    ctx.check()
    await writeFile(marker, id, { mode: 0o600 })
    return bin(id)
  } catch (error) {
    await rm(venv, { recursive: true, force: true })
    throw error
  }
}

export async function commandFor(plan: ServicePlan, directory: string, cache: string, ctx: AppRunContext): Promise<Command> {
  if (!plan.entry || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(plan.id)) throw new Error('本机服务配置无效')
  const dir = join(directory, 'services', plan.id)
  const cwd = plan.kind === 'cli' && !existsSync(dir) ? directory : dir
  if (await realpath(cwd) !== cwd) throw new Error('本机服务目录无效')
  const args = plan.args ?? []
  if (plan.kind === 'cli') return { cwd, executable: executable(plan.entry), args }
  if (plan.kind !== 'python') throw new Error('不支持的本机服务')
  const entry = await safeFile(cwd, plan.entry)
  const python = await interpreter(cwd, cache, plan, ctx)
  const diagnostic = pythonDiagnostic('entry', await readFile(entry, 'utf8'))
  return { cwd, executable: python, diagnostic, args: ['-E', '-s', '-u', entry, ...args], env: {
    VIRTUAL_ENV: dirname(dirname(python)),
    PATH: dirname(python) + (win ? ';' : ':') + (process.env.PATH || ''),
  } }
}

// 标准 RuntimeChildProcess 只接收文本日志，没有 stdin。此处需向命令送入数据并保留原始二进制输出。
export async function runCommand(cmd: Command, input: string, files: ServiceFiles, ctx: AppRunContext) {
  ctx.check()
  const child = spawn(cmd.executable, cmd.args, {
    cwd: cmd.cwd, shell: false, env: { ...buildAllowedRuntimeEnv(), ...cmd.env },
    detached: !win, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const stop = () => { void terminateProcessTree(child) }
  ctx.signal.addEventListener('abort', stop, { once: true })
  const exited = new Promise<void>((resolve, reject) => {
    child.once('error', () => reject(new Error('服务程序无法启动')))
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else {
        const hint = cmd.diagnostic?.hint()
        reject(new Error('服务异常退出，退出码 ' + (code ?? signal) + (hint ? '。' + hint : '')))
      }
    })
  })
  child.stdin.on('error', () => {}) // 有些 CLI 不读取输入，提前关闭管道会触发 EPIPE。
  if (cmd.diagnostic) child.stderr.setEncoding('utf8').on('data', (chunk: string) => cmd.diagnostic?.capture('stderr', chunk))
  else child.stderr.resume()
  child.stdin.end(input)
  try {
    const [result] = await Promise.all([files.collect(child.stdout, ctx.signal), exited])
    ctx.check()
    return result
  } catch (error) {
    stop()
    throw error
  } finally {
    ctx.signal.removeEventListener('abort', stop)
  }
}
