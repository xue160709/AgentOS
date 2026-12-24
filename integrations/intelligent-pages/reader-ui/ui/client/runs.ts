import type { Attributes } from './types'
import { readQuery } from '../runtime/client-query'

export function calendar(): Attributes[] {
  return readQuery<Attributes[]>('runs.calendar', [])
}
