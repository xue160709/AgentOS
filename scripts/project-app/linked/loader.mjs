// Keep the real main bundle byte-for-byte intact and suppress OS window presentation.
export function resolve(name, context, next) {
  if (name === 'electron' && context.parentURL?.endsWith('/dist-electron/main.js')) {
    return { url: new URL('./hidden.mjs', import.meta.url).href, shortCircuit: true }
  }
  return next(name, context)
}
