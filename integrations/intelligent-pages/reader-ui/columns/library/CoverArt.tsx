// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
const ink = '#1c443e',
  red = '#b8462d',
  paper = '#f6f0df',
  sage = '#b1bca6'
const repeat = (n: number, fn: (index: number) => React.ReactNode) => Array.from({ length: n }, (_, i) => fn(i))
const hatch = 'url(#library-hatch)',
  dots = 'url(#library-dots)',
  fine = 'url(#library-fine)'

function Coin({ x, y, n = 1 }: { x: number; y: number; n?: number }) {
  return (
    <g transform={'translate(' + x + ' ' + y + ')'}>
      {repeat(n, (i) => (
        <g key={i} transform={'translate(0 ' + -8 * i + ')'}>
          <path d="M-34 0v8a34 10 0 0 0 68 0V0" fill={ink} />
          {repeat(20, (j) => (
            <path
              key={j}
              d={'M' + (j * 3 - 28) + ' ' + (Math.sqrt(1 - ((j * 3 - 28) / 34) ** 2) * 10).toFixed(2) + 'v7'}
              stroke={paper}
              strokeWidth=".85"
            />
          ))}
          <ellipse rx="34" ry="10" fill={paper} />
          <ellipse rx="29" ry="7.7" fill={fine} strokeWidth=".8" />
        </g>
      ))}
    </g>
  )
}
function Bill() {
  return (
    <>
      <circle cx="291" cy="113" r="101" fill={red} stroke="none" />
      {repeat(14, (i) => (
        <path key={i} d={'M292 ' + (118 + i * 5) + 'h126'} stroke={paper} strokeWidth="1.1" opacity=".72" />
      ))}
      <g strokeWidth=".85">
        {repeat(22, (i) => (
          <path
            key={i}
            d={
              'M' +
              (33 + Math.sin(i / 7) * 21 - i * 0.8).toFixed(2) +
              ' ' +
              (219 + i * 1.75) +
              'h' +
              (327 + 36 * Math.sin(i / 5)).toFixed(2)
            }
            opacity=".68"
          />
        ))}
      </g>
      <path d="M96 177l18-54q2-6 11-6h158q8 0 13 7l24 48v49q0 10-12 10H104q-9 0-9-9Z" fill={ink} />
      <path d="M94 178l21-53q2-6 10-6h144q6 0 10 7l22 47v49q0 8-10 8H103q-10 0-10-9Z" fill={paper} />
      <path d="M97 174l20-48q2-5 9-5h141l22 52Z" fill={dots} stroke="none" />
      <path d="M96 170H300v18H94Z" fill={paper} />
      <rect x="112" y="178" width="170" height="6" rx="2" fill={ink} />
      <path d="M301 177v47M306 180v41M311 179v44M316 183v35" stroke={paper} strokeWidth="1" />
      <path d="M94 189h205v34q-1 6-11 6H103q-9 0-9-7Z" fill={hatch} />
      <rect x="105" y="194" width="66" height="26" rx="4" fill={paper} />
      <circle cx="120" cy="207" r="5.5" fill={red} stroke="none" />
      <path d="M133 204h27m-27 5h27M215 207h65" strokeWidth="2.3" />
      <path d="M116 137h150" strokeWidth="7" strokeLinecap="round" />
      <path d="M128 137q8-41-11-74C100 32 114 14 141 14h138c-29 6-38 20-24 52q17 39 5 71Z" fill={paper} />
      <path d="M279 14q20 1 21 28h-51c0-17 14-28 30-28Z" fill={hatch} />
      <g transform="skewX(8)" strokeWidth="1.5">
        <path d="M133 33h46m-46 5h66" strokeWidth="3" />
        <path d="M131 49h103M134 102h103" strokeDasharray="3 3" />
        {repeat(5, (i) => (
          <path
            key={i}
            d={
              'M' +
              (133 + i * 1.3) +
              ' ' +
              (58 + i * 9) +
              'h' +
              [48, 56, 35, 63, 42][i] +
              'M217 ' +
              (58 + i * 9) +
              'h16'
            }
          />
        ))}
        <path d="M138 113h21m43 0h28" strokeWidth="3" />
      </g>
      <path
        d="M125 181q3 22 32 23h98q26 0 24 25H155l-8-3-8 4-8-4-8 4-8-4-8 4-8-4-8 4-8-4-8 4Q72 203 87 197q11-4 14-16Z"
        fill={ink}
        opacity=".1"
        stroke="none"
      />
      <path
        d="M120 181q21 9 9 29c-10 18-1 31 13 39l10-4 9 5 9-5 9 5 9-5 9 5 9-5 9 5 9-5 9 5 9-5 9 5 9-5 10 4q-24-18-10-39t-7-29Z"
        fill={paper}
      />
      <path d="M141 195h94m-94 5h69m-75 10h97" strokeDasharray="2 2" />
      <path d="M142 228h43" strokeWidth="2.5" />
      <ellipse
        cx="221"
        cy="228"
        rx="21"
        ry="12"
        fill="none"
        stroke={red}
        strokeWidth="2.3"
        transform="rotate(-12 221 228)"
      />
      <path d="M209 229h24" strokeWidth="3" stroke={red} />
      <Coin x={330} y={223} n={5} />
      <Coin x={373} y={231} n={2} />
      <g fill="none" stroke={red} strokeWidth="2">
        <path d="M82 89l-15-15m9 30-28-3m42-22-3-21" />
      </g>
    </>
  )
}
function Speaker() {
  return (
    <>
      <circle cx="307" cy="104" r="82" fill={red} stroke="none" />
      <g strokeWidth=".85" fill="none">
        {repeat(13, (i) => (
          <ellipse key={i} cx="204" cy="82" rx={128 + i * 4} ry={43 + i * 3} opacity=".6" />
        ))}
      </g>
      {repeat(101, (i) => {
        const h = (Math.sin(i * 0.26) ** 4 * 27 + 7) * (Math.sin(i * 0.94) ** 2 + 0.17)
        return (
          <path
            key={i}
            d={'M' + (i * 4 + 13) + ' ' + (146 - h).toFixed(2) + 'v' + (h * 2).toFixed(2)}
            strokeWidth="1"
          />
        )
      })}
      <ellipse cx="217" cy="227" rx="144" ry="17" fill={fine} stroke="none" />
      <path d="M112 94v96a101 39 0 0 0 202 0V94" fill={sage} />
      <path d="M112 94v96a101 39 0 0 0 202 0V94" fill={dots} />
      <path d="M256 110v110q56-5 58-30V94" fill={hatch} />
      <ellipse cx="213" cy="96" rx="101" ry="38" fill={red} />
      <ellipse cx="213" cy="89" rx="101" ry="37" fill={paper} />
      <ellipse cx="213" cy="89" rx="94" ry="32" fill="none" />
      <ellipse cx="213" cy="90" rx="12" ry="5" fill={ink} />
      <path d="M164 90h14m70 0h15m-7-5v10" strokeWidth="2" />
      <rect x="189" y="190" width="41" height="11" rx="5" fill={ink} />
    </>
  )
}
function Screen({ repair }: { repair?: boolean }) {
  return (
    <>
      <circle cx="141" cy="107" r="92" fill={red} stroke="none" />
      <rect x="84" y="47" width="260" height="162" rx="6" fill={ink} />
      <rect x="77" y="40" width="260" height="162" rx="6" fill={paper} />
      <path d="M77 65H337M99 52h3m6 0h3m6 0h3" strokeWidth="3" />
      <path d="M97 81H269V175H97Z" fill={dots} />
      {repair ? (
        <>
          <path d="M124 100l-20 22 20 22m80-44 20 22-20 22M177 90l-26 67" strokeWidth="8" fill="none" />
          <g transform="translate(345 100) rotate(39)">
            <path
              d="M-19-32C-52-11-41 17-17 29v121a17 17 0 1 0 34 0V29C41 17 52-11 19-32V-7L0 6-19-7Z"
              fill={paper}
              strokeWidth="4"
            />
            <rect x="-9" y="35" width="18" height="88" rx="8" fill={hatch} />
            <circle cy="147" r="8" fill={red} />
          </g>
        </>
      ) : (
        <>
          <path d="M100 171l45-64 33 37 41-49 48 76Z" fill={ink} />
          <circle cx="181" cy="105" r="13" fill={red} />
          <path d="M282 85h40m-40 7h38m-38 7h28m-28 20h40m-40 7h38m-38 7h29" />
          <g transform="translate(308 182)">
            <circle r="59" fill={paper} />
            <circle r="52" fill={hatch} />
            <path d="M-30-11h13l18-15v52l-18-15h-13Z" fill={ink} />
            <path d="M11-14q16 14 0 28m8-37q25 23 0 46" stroke={red} strokeWidth="4" fill="none" />
          </g>
        </>
      )}
      <path d="M182 202v21l-35 8h121l-35-8v-21" fill={hatch} />
    </>
  )
}
function Papers() {
  return (
    <>
      <circle cx="290" cy="110" r="96" fill={red} stroke="none" />
      <ellipse cx="225" cy="230" rx="171" ry="16" fill={fine} stroke="none" />
      <path d="M59 98h91l16 16h177v110H59Z" fill={hatch} />
      {repeat(3, (i) => (
        <g key={i} transform={'translate(' + (93 + i * 42) + ' 42) rotate(' + (i * 9 - 11) + ' 74 84)'}>
          <path d="M0 0H140L167 30V170H0Z" fill={paper} strokeWidth="2" />
          <path d="M140 0V30h27" fill={dots} />
          <path d="M16 24h78m-78 12h41" strokeWidth="5" />
          {repeat(8, (j) => (
            <path key={j} d={'M16 ' + (56 + j * 9) + 'h' + (118 - 12 * (j % 3))} />
          ))}
        </g>
      ))}
      <path d="M59 138h307l-23 90H59Z" fill={sage} />
      <path d="M59 138h307l-23 90H59Z" fill={dots} />
      <rect x="103" y="156" width="143" height="52" rx="2" fill={paper} />
      <path d="M121 181h106m-18-15 18 15-18 15" fill="none" stroke={red} strokeWidth="5" />
    </>
  )
}
export default function Print({ id }: { id: string }) {
  return (
    <svg
      width="440"
      height="270"
      viewBox="0 0 440 270"
      aria-hidden="true"
      stroke={ink}
      strokeWidth="1.6"
      strokeLinejoin="round"
    >
      <defs>
        {[
          ['hatch', 4, 33],
          ['fine', 3, 89],
        ].map(([k, n, angle]) => (
          <pattern
            key={k}
            id={'library-' + String(k)}
            width={n}
            height={n}
            patternUnits="userSpaceOnUse"
            patternTransform={'rotate(' + angle + ')'}
          >
            <path d={'M0 0V' + n} stroke={ink} strokeWidth="1.5" />
          </pattern>
        ))}
        <pattern id="library-dots" width="4.25" height="4.25" patternUnits="userSpaceOnUse">
          <circle cx="1.5" cy="1.5" r=".81" fill={ink} stroke="none" />
        </pattern>
      </defs>
      <path d="M39 112h351M130 30v201M324 22v208" strokeWidth=".7" strokeDasharray="3 5" opacity=".52" />
      <path d="M36 112h8m-4-4v8m345-4h8m-4-4v8M320 28h8m-4-4v8" strokeWidth="1.3" />
      {id === 'topic-F3' ? (
        <Bill />
      ) : id === 'topic-AC2' ? (
        <Speaker />
      ) : id === 'story-slide-audio' || id === 'story-first-repair' ? (
        <Screen repair={id === 'story-first-repair'} />
      ) : (
        <Papers />
      )}
    </svg>
  )
}
