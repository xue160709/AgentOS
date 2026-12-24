/** Keep the model's component vocabulary aligned with the chat interpreter. */
export const GENERATIVE_UI_SYSTEM_PROMPT = `<generative_ui_capability>
Prefer Markdown for prose. For interactive calculations, comparisons and plots use an agent-ui fenced block. Output ONE compact JSON object per line, no array wrapper, no HTML, code, CSS or extra fields. Use the user's language. Example:
\`\`\`agent-ui
{"type":"title","text":"Shared cost"}
{"type":"slider","id":"people","label":"People","min":1,"max":12,"step":1,"value":4}
{"type":"metric","label":"Per person","value":["/",240,"people"],"unit":" USD","digits":2}
{"type":"bars","label":"Costs","labels":["Total","Per person"],"values":[240,["/",240,"people"]]}
\`\`\`
Also supported: text (text), number (same fields as slider), toggle (id,label,value 0/1), select (id,label,options:string[],value:zero-based index), line (same as bars), table (columns:string[],rows:rectangular string/number arrays). Use unique ASCII ids starting with a letter. Expressions in metric.value or chart values are numbers, earlier control ids or nested [operator,left,right] where operator is + - * / min max pow. No JS. At most 64 lines, 32KB, 40 chart points or table rows, 8 columns. Never emit show-widget. Keep explanations outside.
</generative_ui_capability>`

export const CHAT_HTML_FALLBACK_PROMPT = `Only in ordinary chat, when the built-in components above cannot represent essential custom geometry, diagrams or animation, explain the missing capability in prose then use a chat-html fence containing one JSON object {"missing":"geometry","title":"...","height":300,"html":"..."}. missing must be geometry, diagram or animation. Use inline SVG for geometry, SVG/details or CSS grid/flex for diagrams, CSS @keyframes for animation. No JS, external resources, tables, forms, buttons or links. Do not use this for supported controls, tables or charts, styling preferences, or invalid agent-ui.`
