// Adapted from IntelligentOS-APP (MIT). See LICENSE in integrations/intelligent-pages.
// Reading suggestions for the 2026-12 edition, never written to the evidence graph.
// Each entry pins a phrase from both titles so a reused ID cannot silently retarget it.
// [trend, topic, reading angle, trend title fragment, topic title fragment]
export const selections=[
  ['make','F1','自建以后还续不续费','自建工具','还续费吗'],
  ['make','A1','谁接手自建工具','自建工具','小工具'],
  ['operate','B5','从查账到改账的权限','查账到改账','改一笔账'],
  ['defend','H2','现场改代码能测出什么','代码质量','当场改程序'],
  ['bystander','K7','谁能拒绝被拍','旁人愿不愿意','摄像眼镜'],
  ['waiting','A2','把等待算进交付时间','等得更久','上线要等多久'],
  ['memory','C1','换助手时带走工作记录','工作记录','半年工作'],
  ['glasses','K8','屏幕和相机值不值得带','眼镜分成','摄像头和屏幕'],
  ['approve','B2','反复确认与例外授权','请人确认','五十次允许'],
  ['tutor','H3','提供提示的时机','最后一步留给学生','下一条提示'],
  ['tutor','H1','撤掉帮助再做一道题','最后一步留给学生','还能做下一题'],
  ['checkout','B8','支付授权与订单执行','走到付款','付款那一步'],
  ['pack','C5','把个人做法交给同事','业务做法','传给同事'],
  ['junior','G1','初级岗位与人才培养','初级编程岗位','初级岗位'],
  ['recorder','C6','被记录会不会改变发言','随身录音','电脑抢着记会议'],
  ['field','D6','到客户现场改流程','驻进客户','客户办公室'],
  ['course','S1','学会核验与学会独立完成','核验 AI','检查答案'],
  ['review','A4','谁负责最后验收','修补和审批','测试全绿'],
  ['regulate','K7','哪些场合需要摘下眼镜','哪些眼镜','要求他摘'],
  ['bill','F2','按任务计价时谁承担失败','单独计费','失败的那次'],
  ['bill','F3','如何看懂新增的用量费','单独计费','AI 账单'],
  ['motion','N2','训练录像中的劳动报酬','第一视角录像','训练数据'],
  ['proof','H7','核验证明与核验题目','数学证明','证明通过'],
  ['discover','F4','推荐以后商家能看见什么','顾客先问助手','被推荐过'],
  ['age','O6','年龄推断出错的后果','推定年龄','猜错了年龄'],
  ['grid','O2','谁来决定错峰用电','电网扩容','电网吃紧'],
  ['ads','F5','购物建议里的赞助标识','广告开始出现','广告应该写'],
  ['watch','K1','手表定位与家庭边界','手表查看位置','手腕上的定位'],
  ['ram','M1','低价电脑的购买门槛','内存变贵','抢内存'],
  ['permit','O1','数据中心落地前的知情权','信息向社区公开','隔壁要建数据中心'],
  ['sim','N3','仿真能省多少真机测试','仿真环境','真机试错'],
  ['search','F6','答案留在搜索页以后','搜索结果','答案留在搜索页'],
  ['integrity','H4','如何说明作业里的 AI 使用','作业划分','疑似 AI'],
  ['contrib','A8','开源项目的审读负担','限制外部贡献','开源项目'],
  ['rides','N6','获准运营和实际服务的距离','自动驾驶车','无人车'],
  ['toys','K2','儿童玩具对话的使用边界','儿童玩具','玩具当朋友'],
  ['music','J4','生成音乐如何分账','AI 生成的音乐','音乐平台']
]

export function pairIndex(rows) {
  const byId=new Map(rows.map(r=>[r.id,r]))
  const result=new Map()
  for(const [t,q,why,word,anchor] of selections){
    const trend=byId.get('trend-'+t),topic=byId.get('topic-'+q)
    if(!trend?.title?.includes(word)||!topic?.title?.includes(anchor))continue
    for(const [a,b] of [[trend,topic],[topic,trend]]){
      if(!result.has(a.id))result.set(a.id,[])
      result.get(a.id).push({...b,editorial:'编辑对读 · '+why})
    }
  }
  return result
}

export function together(original,choices) {
  if(!choices)return original
  const seen=new Map(original.map(v=>[v.id,v]))
  const selected=choices.map(v=>{
    const link=seen.get(v.id)
    seen.delete(v.id)
    // Existing edges keep their route, source, reason and weight for the full index.
    return link?{...link,editorial:v.editorial}:{...v,reason:v.editorial,weight:0}
  })
  return selected.concat([...seen.values()])
}
