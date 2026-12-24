import { useEffect, useState } from 'react'
import { useI18n } from '../../i18n/i18n'

export function ProviderImpact({id}:{id:string}) {
  const {t}=useI18n()
  const [info,setInfo]=useState<string>()
  useEffect(()=>{
    let active=true
    setInfo(undefined)
    const impact = window.claudeChat?.providerImpact?.(id)
    if (!impact) return
    void impact.then(({projects,threads,skills})=>{
      if (active) setInfo(t('settings.models.impact',{projects:projects.join(' · ') || '—',threads,skills}))
    }).catch(()=>{if(active)setInfo(t('settings.models.impactUnknown'))})
    return ()=>{active=false}
  },[id,t])
  return <p className="model-hint" role="status">{info} {t('settings.models.impactHint')}</p>
}
