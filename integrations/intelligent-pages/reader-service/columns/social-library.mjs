import { hasTable, iso } from '../library.mjs'

const kinds = new Set(['interview', 'voice', 'opinion', 'check'])
const text = (s, max = 100) => typeof s === 'string' ? s.trim().slice(0,max) : ''

// 四个发现栏目沿用阅读站条目编号，进入详情时由宿主重新核对条目和原件。
export function socialLibraryQueries(library) {
  return {
    'columnSocial.library': (kind, params = {}) => {
      if (!kinds.has(kind)) throw Error('unsupported_listing')
      const db = library.book()
      const q = text(params?.q), group = text(params?.group, 256), day = text(params?.day)
      const opposed = kind === 'voice' && params?.facet === 'opposed'
      const empty = {q,group,day,opposed,available:false,count:0,rows:[],groups:[],page:1,pages:1}
      if (!hasTable(db,'item')) return empty
      if (day && !iso(day)) return {...empty,available:true,invalidDate:true}
      const groups = db.prepare('SELECT grp, count(*) n FROM item WHERE kind=? GROUP BY grp ORDER BY n DESC,grp LIMIT 500').all(kind)
      const args = [kind]
      const conditions = ['kind=?']
      if (group) { conditions.push('grp=?'); args.push(group) }
      if (day) { conditions.push('day=?'); args.push(day) }
      for (const part of q.split(/\s+/).filter(Boolean).slice(0,6)) {
        conditions.push("instr(lower(coalesce(search,'')||' '||title||' '||coalesce(lead,'')),lower(?))>0")
        args.push(part)
      }
      const vote = index => "CASE WHEN json_valid(payload) THEN json_extract(payload,'$.votes["+index+"]') END"
      if (opposed) conditions.push(vote(1) + '>0')
      const where = ' FROM item WHERE ' + conditions.join(' AND ')
      const count = db.prepare('SELECT count(*) n' + where).get(...args).n
      const pages = Math.max(1,Math.ceil(count / 24))
      const page = Math.max(1,Math.min(pages,Number.parseInt(String(params?.page),10) || 1))
      const sort = kind === 'voice' ? 'CASE WHEN '+vote(1)+' > 0 AND '+vote(0)+' > 0 THEN 0 ELSE 1 END, ' : ''
      const rows = db.prepare("SELECT id,kind,grp,title,day,substr(lead,1,400) lead," +
        vote(0)+' agree,'+vote(1)+' oppose,'+vote(2)+' neutral' + where +
        ' ORDER BY ' + sort + 'day DESC,ord LIMIT 24 OFFSET ?').all(...args,(page-1)*24)
      return {available:true,q,group,day,opposed,groups,count,rows,page,pages}
    }
  }
}
