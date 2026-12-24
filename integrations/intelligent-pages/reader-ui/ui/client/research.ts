import type { Attributes, DailyEntry, Material } from './types'
import { readQuery } from '../runtime/client-query'

export function libraryDays(): string[] {
  return readQuery<string[]>('research.libraryDays', [])
}

export function bulletin(day: string): Attributes[] {
  return readQuery<Attributes[]>('research.bulletin', [day])
}

export function dailyEntries(day: string): DailyEntry[] {
  return readQuery<DailyEntry[]>('research.dailyEntries', [day])
}

export function readingMaterials(id: string): Material[] {
  return readQuery<Material[]>('research.readingMaterials', [id])
}

export function dailyRun(day: string): Attributes {
  return readQuery<Attributes>('research.dailyRun', [day])
}

export function experiment(): Attributes {
  return readQuery<Attributes>('research.experiment', [])
}

export function readerExperiment(): Attributes {
  return readQuery<Attributes>('research.readerExperiment', [])
}

export function linkExperiment(): Attributes {
  return readQuery<Attributes>('research.linkExperiment', [])
}


export function judgment(id: string, version: number | null, entryId: string): Attributes | null {
  return readQuery<Attributes | null>('research.judgment', [id, version, entryId])
}

export function question(id: string, entryId: string): Attributes | null {
  return readQuery<Attributes | null>('research.question', [id, entryId])
}
