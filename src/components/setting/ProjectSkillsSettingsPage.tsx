/**
 * 通用偏好：语言、托盘与侧栏技能开关。
 * General preferences: locale restart prompt, tray/login toggles, sidebar skills.
 */

import { useVoiceState, useWorkspaceVoice, voiceEdit } from '../../multimodal/workspace-voice'
import { useCallback, useEffect, useRef, useState } from 'react'
import { VOICE_COMMAND_SHORTCUT, voiceShortcuts, isVoiceShortcut, type VoiceShortcut } from '../../voice-shortcuts'
import { SaveStatusIndicator } from '../SaveStatusIndicator'
import { GeminiLiveSettings } from './GeminiLiveSettings'
import { IconInline } from '../../icon-inline'
import { getInitialLocale, LOCALE_STORAGE_KEY, useI18n, type AppLocale } from '../../i18n/i18n'

type ProjectSkillsSettingsPageProps = {
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
}

/** `#settings/skills` 视图 / General settings route */
export function ProjectSkillsSettingsPage({ enabled, onEnabledChange }: ProjectSkillsSettingsPageProps) {
  const { locale: sessionLocale, t } = useI18n()
  const [pickerLocale, setPickerLocale] = useState<AppLocale>(() => getInitialLocale())
  const [languageRestartDialogOpen, setLanguageRestartDialogOpen] = useState(false)
  const languageRestartDialogRef = useRef<HTMLDialogElement>(null)
  const [closeToTray, setCloseToTray] = useState(false)
  const [openAtLogin, setOpenAtLogin] = useState(false)
  const [eyeComfortMode, setEyeComfortMode] = useState(false)
  const [voiceShortcut, setVoiceShortcut] = useState<VoiceShortcut>(VOICE_COMMAND_SHORTCUT)
  const [shortcutBusy, setShortcutBusy] = useState(false)
  const [shortcutError, setShortcutError] = useState('')
  const [desktopPrefsHydrated, setDesktopPrefsHydrated] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [localeError, setLocaleError] = useState(false)
  const saving = saveState === 'saving'
  useEffect(() => {
    if (saveState !== 'saved') return
    const timeout = window.setTimeout(() => setSaveState('idle'), 2200)
    return () => window.clearTimeout(timeout)
  }, [saveState])

  const desktopPrefsAvailable = typeof window !== 'undefined' && typeof window.desktop?.getDesktopPreferences === 'function'

  useEffect(() => {
    if (!desktopPrefsAvailable) return
    let cancelled = false
    setLoadFailed(false)
    void window.desktop?.getDesktopPreferences?.().then((prefs) => {
      if (cancelled) return
      setVoiceShortcut(prefs.voiceShortcut ?? VOICE_COMMAND_SHORTCUT)
      if (prefs.voiceShortcutAvailable === false) setShortcutError('settings.general.voiceShortcutConflict')
      setCloseToTray(prefs.closeToTray)
      setOpenAtLogin(prefs.openAtLogin)
      setEyeComfortMode(prefs.eyeComfortMode)
      applyEyeComfortMode(prefs.eyeComfortMode)
      setDesktopPrefsHydrated(true)
    }).catch(() => { if (!cancelled) setLoadFailed(true) })
    return () => {
      cancelled = true
    }
  }, [desktopPrefsAvailable, reload])

  const requestQuit = useCallback(() => {
    const quit = window.desktop?.quitApp
    if (quit) {
      void quit()
      return
    }
    window.close()
  }, [])

  const onVoiceShortcutChange = async (value: string) => {
    if (!isVoiceShortcut(value) || shortcutBusy) return
    setShortcutBusy(true)
    try {
      const prefs = await window.desktop?.setDesktopPreferences?.({ voiceShortcut: value })
      if (prefs?.voiceShortcut !== value || !prefs.voiceShortcutAvailable) throw new Error()
      setVoiceShortcut(value)
      setShortcutError('')
    } catch {
      setShortcutError('settings.general.voiceShortcutError')
    } finally {
      setShortcutBusy(false)
    }
  }

  const savePreference = async (key: 'closeToTray' | 'openAtLogin' | 'eyeComfortMode', value: boolean) => {
    if (saving || !desktopPrefsHydrated) return
    setSaveState('saving')
    try {
      const prefs = await window.desktop?.setDesktopPreferences?.({ [key]: value })
      if (!prefs || prefs[key] !== value) throw new Error()
      if (key === 'closeToTray') setCloseToTray(value)
      if (key === 'openAtLogin') setOpenAtLogin(value)
      if (key === 'eyeComfortMode') {
        setEyeComfortMode(value)
        applyEyeComfortMode(value)
      }
      setSaveState('saved')
    } catch {
      setSaveState('error')
    }
  }

  useEffect(() => {
    const el = languageRestartDialogRef.current
    if (!el) return
    if (languageRestartDialogOpen) {
      if (!el.open) el.showModal()
    } else if (el.open) {
      el.close()
    }
  }, [languageRestartDialogOpen])

  useEffect(() => {
    if (pickerLocale === sessionLocale && languageRestartDialogOpen) {
      setLanguageRestartDialogOpen(false)
    }
  }, [pickerLocale, sessionLocale, languageRestartDialogOpen])

  const handleLocaleSelectChange = useCallback(
    (next: AppLocale) => {
      if (next === pickerLocale) return
      setLocaleError(false)
      try {
        localStorage.setItem(LOCALE_STORAGE_KEY, next)
      } catch {
        setLocaleError(true)
        return
      }
      setPickerLocale(next)
      void window.desktop?.setDesktopPreferences?.({ locale: next }).catch(() => setLocaleError(true))
      void window.desktop?.syncTrayLocale?.(next).catch(() => setLocaleError(true))
      if (next !== sessionLocale) {
        setLanguageRestartDialogOpen(true)
      }
    },
    [pickerLocale, sessionLocale],
  )

  const preferences = useVoiceState({ pickerLocale, localeError, closeToTray, enabled, saveState })
  useWorkspaceVoice([pickerLocale, closeToTray, enabled, saving], {
    language: ([name]) => {
      const next = /英/.test(name) ? 'en' : 'zh'
      return next !== pickerLocale && voiceEdit(next, () => handleLocaleSelectChange(next), () =>
        preferences.current.pickerLocale === next && !preferences.current.localeError &&
        (next === sessionLocale || !!languageRestartDialogRef.current?.open), name)
    },
    keepTray: () => desktopPrefsHydrated && !saving && !closeToTray &&
      voiceEdit('tray', () => savePreference('closeToTray', true), () => preferences.current.closeToTray && preferences.current.saveState === 'saved'),
    sidebarSkills: () => !enabled && voiceEdit('skills', () => onEnabledChange(true), () => preferences.current.enabled),
  }, '#settings-locale-select')

  return (
    <section className="app-main-inner settings-page settings-page--models" id="panel-settings" aria-hidden={false}>
      <header className="settings-page-header">
        <h1 className="app-main-heading">{t('settings.general.pageTitle')}</h1>
        <p className="settings-lede">{t('settings.general.pageLede')}</p>
      </header>

      <div className="settings-stack">
        <section className="settings-section" aria-labelledby="settings-section-language-heading">
          <h2 id="settings-section-language-heading" className="settings-section-heading">
            {t('settings.general.languageHeading')}
          </h2>
          <div className="settings-group">
            <div className="settings-select-row">
              <div className="settings-field-row__meta">
                <p className="settings-select-row__lede">{t('settings.general.languageCaption')}</p>
              </div>
              <div className="settings-select-wrap">
                <select
                  id="settings-locale-select"
                  className="settings-input settings-select"
                  value={pickerLocale}
                  aria-labelledby="settings-section-language-heading"
                  data-mm-label={t('settings.general.languageHeading')}
                  data-mm-aliases={t('settings.general.languageCaption')}
                  data-mm-exposure="value"
                  onChange={(event) => handleLocaleSelectChange(event.target.value as AppLocale)}
                >
                  <option value="zh">{t('settings.general.languageZh')}</option>
                  <option value="en">{t('settings.general.languageEn')}</option>
                </select>
                <span className="settings-select-wrap__chevron" aria-hidden>
                  <IconInline name="chevron" />
                </span>
              </div>
            </div>
          </div>
          {localeError && <p role="alert" className="settings-inline-notice">{t('settings.general.localeError')}</p>}
          {pickerLocale !== sessionLocale && !languageRestartDialogOpen && (
            <p role="status" className="settings-inline-notice">
              {t('settings.general.languageRestartHint')}
              <button type="button" className="btn btn-ghost btn-compact" data-mm-label={t('settings.general.languageRestartTitle')} onClick={() => setLanguageRestartDialogOpen(true)}>
                {t('settings.general.languageRestartTitle')}
              </button>
            </p>
          )}
          <dialog
            ref={languageRestartDialogRef}
            className="settings-restart-dialog"
            aria-labelledby="settings-language-restart-title"
            onClose={() => setLanguageRestartDialogOpen(false)}
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                languageRestartDialogRef.current?.close()
              }
            }}
          >
            <div className="settings-restart-dialog__panel" onClick={(event) => event.stopPropagation()}>
              <h3 id="settings-language-restart-title" className="settings-restart-dialog__title">
                {t('settings.general.languageRestartTitle')}
              </h3>
              <p className="settings-restart-dialog__body">{t('settings.general.languageRestartHint')}</p>
              <div className="settings-restart-dialog__actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-mm-label={t('settings.general.languageRestartLater')}
                  onClick={() => languageRestartDialogRef.current?.close()}
                >
                  {t('settings.general.languageRestartLater')}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-mm-label={t('settings.general.quitApp')}
                  onClick={requestQuit}
                >
                  {t('settings.general.quitApp')}
                </button>
              </div>
            </div>
          </dialog>
        </section>

        {desktopPrefsAvailable ? (
          <section className="settings-section" aria-labelledby="settings-section-desktop-heading">
            <div className="settings-section-header">
              <h2 id="settings-section-desktop-heading" className="settings-section-heading">
                {t('settings.general.desktopHeading')}
              </h2>
              <SaveStatusIndicator status={saveState} message={saveState === 'error' ? t('settings.general.writeError') : null}
                testId="settings-preference-save" />
            </div>
            {loadFailed && (
              <div className="settings-inline-notice" role="alert">
                {t('settings.general.loadError')}
                <button type="button" className="btn btn-ghost btn-compact" data-mm-label={t('settings.autoSave.retry')} onClick={() => setReload(n => n + 1)}>
                  {t('settings.autoSave.retry')}
                </button>
              </div>
            )}
            <div className="settings-group">
              <div className="settings-select-row">
                <div className="settings-field-row__meta">
                  <label className="settings-field-row__label" htmlFor="voice-shortcut">
                    {t('settings.general.voiceShortcut')}
                  </label>
                  <span className="settings-field-row__hint" role="status">
                    {t(shortcutError || 'settings.general.voiceShortcutHint')}
                  </span>
                </div>
                <div className="settings-select-wrap">
                  <select
                    id="voice-shortcut"
                    className="settings-input settings-select"
                    value={voiceShortcut}
                    disabled={!desktopPrefsHydrated || shortcutBusy}
                    data-mm-label={t('settings.general.voiceShortcut')}
                    data-mm-exposure="value"
                    onChange={(event) => void onVoiceShortcutChange(event.target.value)}
                  >
                    {voiceShortcuts.map((shortcut) => <option key={shortcut} value={shortcut}>
                      {shortcut.replace('CommandOrControl', navigator.platform.includes('Mac') ? '⌘' : 'Ctrl')
                        .replace('Option', navigator.platform.includes('Mac') ? '⌥' : 'Alt')}
                    </option>)}
                  </select>
                  <span className="settings-select-wrap__chevron" aria-hidden><IconInline name="chevron" /></span>
                </div>
              </div>
              <label id="settings-tray" className="settings-switch-row">
                <span className="settings-field-row__meta">
                  <span className="settings-field-row__label">{t('settings.general.closeToTray')}</span>
                  <span className="settings-field-row__hint">{t('settings.general.closeToTrayHint')}</span>
                </span>
                <span className="settings-switch-control">
                  <input
                    type="checkbox"
                    className="settings-switch-input"
                    checked={closeToTray}
                    disabled={!desktopPrefsHydrated}
                    aria-disabled={!desktopPrefsHydrated || saving}
                    data-mm-label={t('settings.general.closeToTray')}
                    data-mm-aliases={t('settings.general.closeToTrayHint')}
                    data-mm-exposure="value"
                    onChange={(event) => void savePreference('closeToTray', event.target.checked)}
                  />
                  <span className="settings-switch-track" aria-hidden="true">
                    <span className="settings-switch-thumb" />
                  </span>
                </span>
              </label>
              <label id="settings-startup" className="settings-switch-row">
                <span className="settings-field-row__meta">
                  <span className="settings-field-row__label">{t('settings.general.openAtLogin')}</span>
                  <span className="settings-field-row__hint">{t('settings.general.openAtLoginHint')}</span>
                </span>
                <span className="settings-switch-control">
                  <input
                    type="checkbox"
                    className="settings-switch-input"
                    checked={openAtLogin}
                    disabled={!desktopPrefsHydrated}
                    aria-disabled={!desktopPrefsHydrated || saving}
                    data-mm-label={t('settings.general.openAtLogin')}
                    data-mm-aliases={t('settings.general.openAtLoginHint')}
                    data-mm-exposure="value"
                    onChange={(event) => void savePreference('openAtLogin', event.target.checked)}
                  />
                  <span className="settings-switch-track" aria-hidden="true">
                    <span className="settings-switch-thumb" />
                  </span>
                </span>
              </label>
              <label id="settings-comfort" className="settings-switch-row">
                <span className="settings-field-row__meta">
                  <span className="settings-field-row__label">{t('settings.general.eyeComfortMode')}</span>
                  <span className="settings-field-row__hint">{t('settings.general.eyeComfortModeHint')}</span>
                </span>
                <span className="settings-switch-control">
                  <input
                    type="checkbox"
                    className="settings-switch-input"
                    checked={eyeComfortMode}
                    disabled={!desktopPrefsHydrated}
                    aria-disabled={!desktopPrefsHydrated || saving}
                    data-mm-label={t('settings.general.eyeComfortMode')}
                    data-mm-aliases={t('settings.general.eyeComfortModeHint')}
                    data-mm-exposure="value"
                    onChange={(event) => void savePreference('eyeComfortMode', event.target.checked)}
                  />
                  <span className="settings-switch-track" aria-hidden="true">
                    <span className="settings-switch-thumb" />
                  </span>
                </span>
              </label>
            </div>
          </section>
        ) : null}

        <section className="settings-section" aria-labelledby="settings-section-sidebar-heading">
          <h2 id="settings-section-sidebar-heading" className="settings-section-heading">
            {t('settings.general.sidebarHeading')}
          </h2>
          <div className="settings-group">
            <label id="settings-sidebar-skills" className="settings-switch-row">
              <span className="settings-field-row__meta">
                <span className="settings-field-row__label">
                  <IconInline name="chip" />
                  {t('settings.general.showProjectSkills')}
                </span>
                <span className="settings-field-row__hint">{t('settings.general.showProjectSkillsHint')}</span>
              </span>
              <span className="settings-switch-control">
                <input
                  type="checkbox"
                  className="settings-switch-input"
                  checked={enabled}
                  data-mm-label={t('settings.general.showProjectSkills')}
                  data-mm-aliases={t('settings.general.showProjectSkillsHint')}
                  data-mm-exposure="value"
                  onChange={(event) => onEnabledChange(event.target.checked)}
                />
                <span className="settings-switch-track" aria-hidden="true">
                  <span className="settings-switch-thumb" />
                </span>
              </span>
            </label>
          </div>
        </section>

        <GeminiLiveSettings />
      </div>
    </section>
  )
}

function applyEyeComfortMode(enabled: boolean) {
  document.documentElement.classList.toggle('is-eye-comfort', enabled)
}
