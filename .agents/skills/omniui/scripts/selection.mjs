// Generated from packages/core/src/selection.ts by npm run sync:skill.
const utf8 = new TextEncoder();
function positive(value) {
    if (!Number.isSafeInteger(value) || value < 1)
        throw new RangeError("Invalid context budget");
    return value;
}
export function measureContext(value, budget = {}) {
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    if (serialized === undefined)
        throw new TypeError("Not a serializable UI context");
    const bytes = utf8.encode(serialized).length;
    const maxBytes = positive(budget.maxBytes ?? 4800);
    const maxTokens = positive(budget.maxTokens ?? 1200);
    const tokens = budget.countTokens ? positive(budget.countTokens(serialized)) : undefined;
    return { bytes, tokens, fits: bytes <= maxBytes && (tokens ?? bytes) <= maxTokens };
}
/** Never truncate a string, action schema, confirmation, or UTF-8 sequence to fit. */
export function fitContext(candidates, budget) {
    for (const candidate of candidates)
        if (measureContext(candidate, budget).fits)
            return candidate;
    throw new RangeError("UI context exceeds budget");
}
const validKey = (key) => typeof key === "string" ? Boolean(key.trim()) : Number.isSafeInteger(key);
const normalized = (value) => value.trim().normalize("NFC").toLowerCase();
/** Parse model data, not code. No arbitrary filters, IDs, versions, or approval flags. */
export function parseSelector(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null)
        return;
    const keys = Reflect.ownKeys(value);
    if (keys.some(k => !("value" in Object.getOwnPropertyDescriptor(value, k))))
        return;
    if (!Object.hasOwn(value, "kind"))
        return;
    const { kind, index, text } = value;
    if (keys.length === 1 && (kind === "selected" || kind === "all"))
        return { kind };
    if (keys.length !== 2)
        return;
    if (kind === "ordinal" && Object.hasOwn(value, "index") && typeof index === "number" &&
        Number.isSafeInteger(index) && index > 0)
        return { kind, index };
    if (kind === "query" && Object.hasOwn(value, "text") && typeof text === "string" &&
        text.trim() && text.length <= 256)
        return { kind, text: text.trim() };
}
export function resolveSelector(view, value) {
    const selector = parseSelector(value);
    if (!selector || typeof view?.scope !== "string" || !view.scope.trim() || !validKey(view.revision) ||
        typeof view.complete !== "boolean" || !Array.isArray(view.rows) || !Array.isArray(view.selectedIds))
        return { status: "invalid" };
    if (!view.complete && selector.kind !== "selected")
        return { status: "incomplete" };
    const byId = new Map();
    for (const row of view.rows) {
        if (!row || !validKey(row.id) || !validKey(row.version) || byId.has(row.id) ||
            (row.disabled !== undefined && typeof row.disabled !== "boolean") ||
            (row.label !== undefined && typeof row.label !== "string") ||
            (row.aliases !== undefined && (!Array.isArray(row.aliases) || !row.aliases.every((s) => typeof s === "string"))))
            return { status: "invalid" };
        byId.set(row.id, row);
    }
    let matches;
    switch (selector.kind) {
        case "query": {
            const term = normalized(selector.text);
            matches = view.rows.filter(r => (r.label && normalized(r.label) === term) ||
                r.aliases?.some((alias) => normalized(alias) === term));
            if (matches.length > 1)
                return { status: "ambiguous" };
            break;
        }
        case "ordinal":
            matches = view.rows.slice(selector.index - 1, selector.index);
            break;
        case "selected": {
            const ids = new Set(view.selectedIds);
            if (ids.size !== view.selectedIds.length || view.selectedIds.some(id => !byId.has(id)))
                return { status: "incomplete" };
            matches = view.rows.filter(r => ids.has(r.id));
            break;
        }
        case "all":
            matches = view.rows;
    }
    if (!matches.length)
        return { status: "missing" };
    if (matches.some(row => row.disabled))
        return { status: "unavailable" };
    // Compare exact ordered identities and versions, not a count or a lossy digest.
    const members = Object.freeze(matches.map(({ id, version }) => Object.freeze({ id, version })));
    return { status: "resolved", proof: Object.freeze({
            scope: view.scope, revision: view.revision, selector: Object.freeze(selector), members,
        }) };
}
export function selectionMatches(proof, view) {
    if (view.scope !== proof.scope || view.revision !== proof.revision)
        return false;
    const next = resolveSelector(view, proof.selector);
    return next.status === "resolved" && next.proof.members.length === proof.members.length &&
        next.proof.members.every((m, i) => m.id === proof.members[i].id && m.version === proof.members[i].version);
}
/** @internal Shared with the standalone Skill's single-operation session. */
export function authorizationTurns() {
    let active;
    const replace = (next) => {
        const previous = active;
        // Invalidate first. An abort listener can synchronously start another turn.
        active = next;
        previous?.interrupt?.();
    };
    return {
        cancel() { replace(); },
        begin() {
            const turn = {};
            replace(turn);
            const expires = Date.now() + 30_000;
            const cancel = () => { if (active === turn)
                replace(); };
            const current = () => active === turn && Date.now() < expires;
            async function authorize(check) {
                if (!current() || turn.interrupt)
                    return false;
                const controller = new AbortController();
                // Unblock even when the host ignores the signal. Both gates share the
                // original deadline. A commit already submitted still needs a receipt.
                const interrupted = new Promise(resolve => {
                    turn.interrupt = () => { resolve(false); controller.abort(); };
                });
                const timer = setTimeout(cancel, Math.max(0, expires - Date.now()));
                try {
                    return await Promise.race([check(controller.signal), interrupted]) === true;
                }
                catch {
                    return false;
                }
                finally {
                    clearTimeout(timer);
                    turn.interrupt = undefined;
                }
            }
            return { cancel, current, attached: () => active === turn, authorize };
        },
    };
}
/** A single active turn per host session. Capture at speech start, before awaiting a model. */
export function selectionSession(host) {
    const turns = authorizationTurns();
    return {
        cancel: turns.cancel,
        begin() {
            const turn = turns.begin();
            const { cancel, current } = turn;
            const initial = structuredClone(host.read());
            let used = false;
            return {
                cancel,
                // Action must be chosen by the host allowlist; authorize must also approve the scope/selector.
                async propose(action, selector) {
                    if (!current() || used)
                        return { status: "stale" };
                    used = true;
                    if (typeof action !== "string" || !action.trim())
                        return { status: "invalid" };
                    const result = resolveSelector(initial, selector);
                    if (result.status !== "resolved")
                        return result;
                    const { proof } = result;
                    const valid = () => {
                        try {
                            return current() && selectionMatches(proof, host.read()) && current();
                        }
                        catch {
                            return false;
                        }
                    };
                    const authorized = () => turn.authorize(signal => host.authorize(action, proof, signal));
                    const attached = () => {
                        try {
                            return turn.attached() && host.read().scope === proof.scope && turn.attached();
                        }
                        catch {
                            return false;
                        }
                    };
                    if (!valid())
                        return { status: "stale" };
                    if (!await authorized())
                        return { status: current() ? "denied" : "stale" };
                    if (!valid())
                        return { status: "stale" };
                    const preview = Object.freeze({ action, count: proof.members.length, selector: proof.selector });
                    let consumed = false;
                    return {
                        status: "needs_confirmation", preview, proof, cancel,
                        async approve() {
                            if (consumed || !valid())
                                return { status: "stale" };
                            consumed = true;
                            if (!await authorized())
                                return { status: current() ? "denied" : "stale" };
                            if (!valid())
                                return { status: "stale" };
                            const requestId = crypto.randomUUID();
                            try {
                                const receipt = await host.commit(action, proof, requestId);
                                if (!attached())
                                    return { status: "detached", requestId };
                                return { status: receipt?.requestId === requestId && receipt.committed === true ? "changed" : "unverified", requestId };
                            }
                            catch {
                                return { status: attached() ? "unverified" : "detached", requestId };
                            }
                        },
                    };
                },
            };
        },
    };
}
