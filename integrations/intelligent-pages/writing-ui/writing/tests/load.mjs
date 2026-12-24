import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

export async function load(entry, electron, { bundle = false } = {}) {
  const result = await build({
    stdin: { contents: entry, resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts' },
    write: false,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    // ESM-only remark plugins must keep their original default export.
    packages: bundle ? undefined : 'external',
  })
  const module = { exports: {} }
  const require = createRequire(import.meta.url)
  Function(
    'exports',
    'module',
    'require',
    result.outputFiles[0].text,
  )(module.exports, module, (name) => (name === 'electron' ? electron : require(name)))
  return module.exports
}
