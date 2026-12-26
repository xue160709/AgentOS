/** Local session only. Do not send frames, authorization callbacks or approvals to a model. */
export type LiveFrame = Readonly<{
  window: string
  revision: string
  page: string
  epoch: number
  seq: number
  selected: readonly string[]
}>
export type LiveDelta = Omit<LiveFrame, "page"> & { readonly base: number }
export type LiveTarget = Readonly<{ id: string; version: number | string }>
export type DisclosedTarget = LiveTarget & Readonly<Record<string, string | number | boolean | undefined>>
export type LiveUpdate =
  | { snapshot: LiveFrame; targets: DisclosedTarget[] }
  | { delta: LiveDelta; targets: DisclosedTarget[]; removed: string[] }

export function liveContext<Row extends LiveTarget>(
  snapshot: () => LiveFrame,
  lookup: (id: string) => Row | null | undefined,
  options?: { fields?: readonly string[] },
): { read(delta?: LiveDelta): LiveUpdate }

export type Sentence<Result> = Readonly<{
  interim(text: string): string | undefined
  /** Finish audio collection and accept a single final. */
  stop(): void
  cancel(): void
  /** A stale preview is discarded. An in-flight write can still return its request ID. */
  final(text: string): Promise<Awaited<Result> | undefined | {status:"detached"; requestId:string}> | undefined
}>
export function voice<Source, Result>(
  startTurn: (source: Source) => { cancel(): void; submit(text: string): Result },
  options?: { finalTimeoutMs?: number; requireStop?: boolean },
): { start(source: Source): Sentence<Result>; cancel(): void }

type Awaitable<T> = T | PromiseLike<T>
export type OperationResult =
  | { status: "stale" | "denied" }
  | { status: "changed" | "unverified" | "detached"; requestId: string }
export type OperationProposal<Plan> = OperationResult | { status: "clarify" } | {
  status: "needs_confirmation"
  preview: Plan
  approve(): Promise<OperationResult>
  cancel(): void
}
export interface OperationHost<Snapshot, Input, Plan extends object> {
  snapshot(): Snapshot
  /** Both checks share the turn's original 30-second deadline. Authorization has no side effects. */
  authorize(proposal: Input, signal?: AbortSignal): Awaitable<boolean>
  /** Only an explicit confirm:false skips approval. Plans must survive JSON serialization. */
  resolve(proposal: Input): Plan | null | undefined | false
  inScope(snapshot: Snapshot): boolean
  commit(requestId: string, plan: Plan, serializedAnchor: string): Awaitable<{ requestId: string; committed: boolean }>
}
export function operations<Snapshot, Input, Plan extends object>(
  host: OperationHost<Snapshot, Input, Plan>,
): {
  begin(): { cancel(): void; propose(input: Input): Promise<OperationProposal<Plan>> }
  cancel(): void
}
