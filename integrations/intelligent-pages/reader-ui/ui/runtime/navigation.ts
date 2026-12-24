export class ReaderNotFoundError extends Error {
  readonly digest = 'READER_NOT_FOUND'
}
export function notFound(): never {
  throw new ReaderNotFoundError('在当前文件夹中未找到这份资料，或版本已发生变化。')
}
