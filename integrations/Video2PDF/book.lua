-- Only the two numbered anchor types emitted by the transcript writer are HTML.
function RawBlock(el)
  if el.text:match('^<a id="c%d+"></a>$') or el.text:match('^<a id="source%d+"></a>$') then
    return el
  end
  return pandoc.Para({pandoc.Str(el.text)})
end
function RawInline(el)
  if el.text:match('^<a id="c%d+">$') or el.text:match('^<a id="source%d+">$') or el.text == "</a>" then
    return el
  end
  return pandoc.Str(el.text)
end
function Image(el)
  if el.src:match("^screenshots/%d+%.jpg$") then return el end
  return pandoc.Str(pandoc.utils.stringify(el.caption))
end
function Link(el)
  if el.target:match("^https?://") or el.target:match("^#") then return el end
  return el.content
end
function Para(el)
  local first = el.content[1]
  if first and first.t == "Str" then
    local ts, rest = first.text:match("^(%d%d+:%d%d:%d%d)(.*)$")
    if ts then
      el.content[1] = pandoc.Str(rest)
      el.content:insert(1, pandoc.Span({pandoc.Str(ts)}, {class="time"}))
    end
  end
  return el
end
