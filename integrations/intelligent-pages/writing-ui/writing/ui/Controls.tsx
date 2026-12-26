import { createContext, type RefObject, useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode, type FormHTMLAttributes, type SyntheticEvent } from 'react'
import { X, type LucideIcon } from 'lucide-react'

export const WritingSurface = createContext<RefObject<HTMLDivElement | null> | null>(null)

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon?: LucideIcon; caption?: string }
export function Button({ label, icon: Icon, caption, children, className = '', ...props }: ButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      data-mm-label={label}
      className={'wr-button ' + (caption || children ? '' : 'wr-icon ') + className}
      {...props}
    >
      {Icon && <Icon size={15} strokeWidth={1.8} aria-hidden />}
      {caption && <span>{caption}</span>}
      {children}
    </button>
  )
}

export function Modal({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const el = dialog.current!
    const previous = document.activeElement
    el.showModal()
    el.querySelector<HTMLElement>('[data-initial]')?.focus()
    return () => {
      el.close()
      if (document.activeElement === document.body && previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      className="wr-dialog"
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="wr-modal-body">
        <header>
          <h2 id={id}>{title}</h2>
          <Button label="关闭" icon={X} disabled={busy} onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  )
}

// 沙箱禁用原生表单导航。按下提交按钮或在输入框回车时只执行本地操作，保留浏览器字段校验。
type LocalFormProps = Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> & {
  onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void
}
export function LocalForm({ onSubmit, ...props }: LocalFormProps) {
  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault()
    if (event.currentTarget.reportValidity()) onSubmit(event)
  }
  return <form {...props}
    onSubmit={submit}
    onClick={event => {
      if (event.defaultPrevented || !(event.target instanceof Element)) return
      const button = event.target.closest<HTMLButtonElement>('button:not([type]),button[type="submit"],input[type="submit"]')
      if (button && !button.disabled && button.form === event.currentTarget) submit(event)
    }}
    onKeyDown={event => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.key !== 'Enter' ||
        !(event.target instanceof HTMLInputElement) ||
        ['file', 'button', 'submit', 'reset', 'image'].includes(event.target.type)) return
      const button = event.currentTarget.querySelector<HTMLButtonElement>('button:not([type]),button[type="submit"],input[type="submit"]')
      if (button?.disabled) event.preventDefault()
      else submit(event)
    }}
  />
}
