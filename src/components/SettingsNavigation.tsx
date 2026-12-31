import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/i18n'
import { IconInline } from '../icon-inline'
import { SemanticButton } from '../multimodal/semantic-controls'
import { getSettingsSidebarNav } from './app-shell-constants'
import type { SettingsCategoryId } from './types'
import './settings-navigation.css'

type Topic = { category: SettingsCategoryId; label: string; terms: string; target?: string; desktop?: boolean }

// 仅查内置名称和同义词，绝不读取项目名、账号或凭据。
const topics: Topic[] = [
  { category: 'skills', label: 'settings.general.languageHeading', target: 'settings-locale-select', terms: '语言 切换 中文 英文 English Chinese language' },
  { category: 'skills', label: 'settings.general.voiceShortcut', target: 'voice-shortcut', desktop: true, terms: '快捷键 热键 语音 命令 shortcut hotkey voice' },
  { category: 'skills', label: 'settings.general.closeToTray', target: 'settings-tray', desktop: true, terms: '关闭窗口 退出 后台 托盘 菜单栏 tray quit close menu bar' },
  { category: 'skills', label: 'settings.general.openAtLogin', target: 'settings-startup', desktop: true, terms: '开机 启动 自启 登录 startup launch login' },
  { category: 'skills', label: 'settings.general.eyeComfortMode', target: 'settings-comfort', desktop: true, terms: '护眼 外观 暖色 蓝光 颜色 eye comfort warm blue light appearance' },
  { category: 'skills', label: 'settings.general.showProjectSkills', target: 'settings-sidebar-skills', terms: '侧边栏 侧栏 技能 sidebar skills' },
  { category: 'skills', label: 'live.settingsTitle', target: 'live-key-heading', terms: '语音 实时 通话 密钥 Gemini Live voice api key' },
  { category: 'general', label: 'settings.models.tools', target: 'model-tools-title', terms: '安装 登录 Claude Code Codex Antigravity DeepSeek Harness CLI login install' },
  { category: 'general', label: 'settings.models.providersHeading', target: 'settings-section-providers-heading', terms: '添加模型 个人 账号 账户 密钥 自定义 API key account OpenAI' },
  { category: 'general', label: 'activity.usage', target: 'usage-heading', terms: '用量 统计 消耗 费用 token usage cost' },
  { category: 'general', label: 'settingsNav.git', target: 'settings-git', terms: 'git 版本管理 文件历史 version control' },
]
const aliases: Partial<Record<SettingsCategoryId, string>> = {
  search: '搜索 搜索引擎 联网 密钥 WebSearch Brave Tavily DuckDuckGo API key web search',
  weixin: '微信 扫码 wechat weixin',
  'website-bindings': '网站 浏览器 网页 登录 website browser',
  mcp: '连接工具 MCP 外部服务 tools integrations',
  agent: 'Agent模式 助手 项目 偏好 身份 USER IDENTITY assistant instructions',
  updates: '更新 关于 版本 升级 version about update',
  developer: '开发者 清理 重置 developer reset',
}
const groupStarts: Partial<Record<SettingsCategoryId, string>> = {
  general: 'settingsNav.common', weixin: 'settingsNav.connections', updates: 'settingsNav.system',
}
const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, '')

export function SettingsNavigation({ current, onOpen }: {
  current: SettingsCategoryId
  onOpen: (id: SettingsCategoryId) => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [destination, setDestination] = useState<Topic>()
  const container = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const nav = getSettingsSidebarNav()
  const label = (id: SettingsCategoryId) => t(nav.find(item => item.id === id)?.labelKey ?? 'sidebar.settingsSection')
  const search = normalize(query)
  const results: Topic[] = search ? [
    ...nav.filter(item => !item.disabled).map(({ id, labelKey }) => ({
      category: id, label: labelKey, terms: aliases[id] ?? '',
    })),
    ...topics.filter(topic => !topic.desktop || window.desktop?.getDesktopPreferences),
  ].filter(topic => normalize(t(topic.label) + ' ' + topic.terms).includes(search)) : []

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    field.current?.focus()
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [open])

  useEffect(() => {
    if (!destination || destination.category !== current) return
    const focus = () => {
      const anchor = destination.target && document.getElementById(destination.target)
      // 部分服务信息要等设置读取完成才渲染，不把焦点送到后台保留的聊天标题。
      const control = anchor instanceof HTMLLabelElement ? anchor.control : anchor
      const element = control || Array.from(document.querySelectorAll<HTMLElement>('.app-main h1'))
        .find(heading => heading.getClientRects().length > 0)
      if (!element || !element.getClientRects().length) return false
      if (element.matches(':disabled')) return false
      if (element.tabIndex < 0) element.tabIndex = -1
      element.focus({ preventScroll: true })
      const row = element.closest('.settings-switch-row, .settings-select-row') ?? element
      row.scrollIntoView({ block: 'nearest' })
      setDestination(undefined)
      return true
    }
    if (focus()) return
    // 设置页首次打开时可能仍在分包加载。
    const observer = new MutationObserver(focus)
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['disabled'] })
    const timeout = window.setTimeout(() => setDestination(undefined), 3000)
    return () => { observer.disconnect(); window.clearTimeout(timeout) }
  }, [destination, current])

  function select(category: SettingsCategoryId, topic?: Topic) {
    setQuery('')
    setOpen(false)
    setDestination(topic ?? (open ? { category, label: '', terms: '' } : undefined))
    onOpen(category)
  }

  return (
    <div ref={container} className="settings-navigation no-drag"
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        if (query) { setQuery(''); field.current?.focus() }
        else if (open) { setOpen(false); trigger.current?.focus() }
        else return
        event.preventDefault()
        event.stopPropagation()
      }}>
      <button type="button" ref={trigger} className="app-nav-item settings-navigation-toggle" data-mm-label={label(current)}
        aria-expanded={open} aria-controls="settings-navigation-list" onClick={() => setOpen(!open)}>
        <span>{label(current)}</span><IconInline name="chevron" />
      </button>
      <div id="settings-navigation-list" className={'settings-nav-list' + (open ? ' is-open' : '')}>
        <div className="settings-finder">
          <IconInline name="search" />
          <input type="text" autoComplete="off" spellCheck={false} ref={field} data-mm-sensitive="true"
            aria-label={t('settingsNav.find')} placeholder={t('settingsNav.find')} value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && results[0]) {
                event.preventDefault()
                select(results[0].category, results[0])
              }
            }} />
          {query && <button type="button" aria-label={t('settingsNav.clear')} data-mm-label={t('settingsNav.clear')}
            onClick={() => { setQuery(''); field.current?.focus() }}><IconInline name="x" /></button>}
        </div>
        {search ? (
          <>
            <div role="status" className="app-sidebar-section-label">
              {results.length ? t('settingsNav.results', { count: results.length }) : t('settingsNav.empty')}
            </div>
            {results.map(topic => (
              <button className="app-nav-item settings-find-result" type="button" key={topic.label} data-mm-label={t(topic.label)}
                onClick={() => select(topic.category, topic)}>
                {t(topic.label)}{topic.target && <small>{label(topic.category)}</small>}
              </button>
            ))}
          </>
        ) : nav.map(item => {
          const active = item.id === current
          const group = groupStarts[item.id]
          return (
            <div key={item.id}>
              {group && <div className="app-sidebar-section-label">{t(group)}</div>}
              <SemanticButton type="button" disabled={item.disabled} aria-current={active ? 'page' : undefined}
                className={'app-nav-item' + (active ? ' is-active' : '')} data-settings-category={item.id}
                semantic={{
                  id: 'agentos.control.settings.category.' + item.id, role: 'button',
                  label: t(item.labelKey), actions: ['press'],
                  state: { active, enabled: !item.disabled, category: item.id },
                }}
                onClick={() => select(item.id)}>
                <IconInline name={item.icon} />
                <span>{t(item.labelKey)}</span>
              </SemanticButton>
            </div>
          )
        })}
      </div>
    </div>
  )
}
