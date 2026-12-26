// Generated from packages/core/src/selection.ts by npm run sync:skill.
export type ContextBudget = {
    /** Hard cap on the UTF-8 bytes of the compact serialized context. */
    maxBytes?: number;
    /** Defaults to 1200. Without a tokenizer, reserve one unit per UTF-8 byte. */
    maxTokens?: number;
    countTokens?: (serialized: string) => number;
};
export declare function measureContext(value: unknown, budget?: ContextBudget): {
    bytes: number;
    tokens: number | undefined;
    fits: boolean;
};
/** Never truncate a string, action schema, confirmation, or UTF-8 sequence to fit. */
export declare function fitContext<T>(candidates: Iterable<T>, budget?: ContextBudget): T;
export type Selector = {
    kind: "selected";
} | {
    kind: "ordinal";
    index: number;
} | {
    kind: "query";
    text: string;
} | {
    kind: "all";
};
export type SelectionKey = string | number;
export type SelectionMember = Readonly<{
    id: SelectionKey;
    version: SelectionKey;
}>;
export type SelectionRow = SelectionMember & {
    readonly label?: string;
    readonly aliases?: readonly string[];
    /** Keep unavailable rows in presentation order, never in an executable plan. */
    readonly disabled?: boolean;
};
export type SelectionView = {
    /** Opaque host identity covering principal, grant, window, page and collection/filter. */
    readonly scope: string;
    /** Monotonic generation. Increase on sort, selection, navigation and permission changes, including ABA. */
    readonly revision: SelectionKey;
    /** True only for a complete authorized result, never a loaded page of a larger list. */
    readonly complete: boolean;
    readonly rows: readonly SelectionRow[];
    readonly selectedIds: readonly SelectionKey[];
};
export type SelectionProof = Readonly<{
    scope: string;
    revision: SelectionKey;
    selector: Readonly<Selector>;
    /** Private host material. Never pass it to the model. */
    members: readonly SelectionMember[];
}>;
export type SelectionResult = {
    status: "resolved";
    proof: SelectionProof;
} | {
    status: "invalid" | "incomplete" | "unavailable" | "missing" | "ambiguous";
};
/** Parse model data, not code. No arbitrary filters, IDs, versions, or approval flags. */
export declare function parseSelector(value: unknown): Selector | undefined;
export declare function resolveSelector(view: SelectionView, value: unknown): SelectionResult;
export declare function selectionMatches(proof: SelectionProof, view: SelectionView): boolean;
export type SelectionHost = {
    read(): SelectionView;
    /** Abort outstanding permission checks on cancellation, replacement or expiry. Never write here. */
    authorize(action: string, proof: SelectionProof, signal?: AbortSignal): boolean | Promise<boolean>;
    /** In one host transaction recheck the grant and selectionMatches, dedupe by requestId, then write. */
    commit(action: string, proof: SelectionProof, requestId: string): Promise<{
        requestId: string;
        committed: boolean;
    }>;
};
type SelectionStop = {
    status: "stale" | "denied";
};
type SelectionOutcome = SelectionStop | {
    status: "changed" | "unverified" | "detached";
    requestId: string;
};
export type SelectionProposal = SelectionStop | Exclude<SelectionResult, {
    status: "resolved";
}> | {
    status: "needs_confirmation";
    preview: Readonly<{
        action: string;
        count: number;
        selector: Readonly<Selector>;
    }>;
    /** Only the trusted host may inspect or approve these exact members. */
    proof: SelectionProof;
    approve(): Promise<SelectionOutcome>;
    cancel(): void;
};
/** @internal Shared with the standalone Skill's single-operation session. */
export declare function authorizationTurns(): {
    cancel(): void;
    begin(): {
        cancel: () => void;
        current: () => boolean;
        attached: () => boolean;
        authorize: (check: (signal: AbortSignal) => boolean | PromiseLike<boolean>) => Promise<boolean>;
    };
};
/** A single active turn per host session. Capture at speech start, before awaiting a model. */
export declare function selectionSession(host: SelectionHost): {
    cancel: () => void;
    begin(): {
        cancel: () => void;
        propose(action: string, selector: unknown): Promise<SelectionProposal>;
    };
};
export {};
