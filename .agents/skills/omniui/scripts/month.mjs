// Convert local calendar boundaries to instants using the host's IANA zone database.
export function lastMonth(now, timeZone) {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  })
  const parts = (t) =>
    Object.fromEntries(
      format
        .formatToParts(t)
        .filter((x) => x.type !== "literal")
        .map((x) => [x.type, Number(x.value)]),
    )
  const { year, month } = parts(now)
  function midnight(m) {
    const wall = Date.UTC(year, m, 1)
    let utc = wall
    for (let i = 0; i < 4; i++) {
      const p = parts(utc)
      const diff = wall - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
      if (!diff) return new Date(utc).toISOString()
      utc += diff
    }
    throw Error("ambiguous month boundary")
  }
  return { from: midnight(month - 2), to: midnight(month - 1), timeZone }
}

export function desktopView(request, render) {
  let epoch = 0
  function clear() {
    epoch++
    render([])
  }
  return {
    clear,
    async find(text, now, timeZone, limit = 20) {
      clear()
      const token = epoch
      if (!text.includes("上月") || !text.includes("修改")) return "clarify"
      const range = lastMonth(now, timeZone)
      const files = []
      let cursor = 0,
        pages = 0
      do {
        if (++pages > 1000) throw Error("page limit")
        const result = await request({ method: "files", filters: { ...range, cursor, limit } })
        if (epoch !== token || result.status === "denied") return "denied"
        if (!Array.isArray(result.items) || result.items.length > limit) throw Error("incomplete page")
        files.push(...result.items)
        if (result.next !== null && !(Number.isSafeInteger(result.next) && result.next > cursor))
          throw Error("bad cursor")
        cursor = result.next
      } while (cursor !== null)
      render(files)
      return range
    },
  }
}
