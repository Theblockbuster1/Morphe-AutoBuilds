import { useEffect, useRef, useState, type ReactNode } from 'react'
import { hue } from './format'
import type { Verdict } from './model'
import { VERDICT_LABEL } from './model'

export function Avatar({ name, iconUrl, seed }: { name: string; iconUrl?: string | null; seed: string }) {
  if (iconUrl) return <img className="avatar" src={iconUrl} alt="" />
  return (
    <span className="avatar letter" style={{ background: `hsl(${hue(seed)} 42% 42%)` }}>
      {(name.trim()[0] || '?').toUpperCase()}
    </span>
  )
}

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict ${verdict}`}>{VERDICT_LABEL[verdict]}</span>
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { id: T; label: string }[]
  onChange: (id: T) => void
}) {
  return (
    <div className="seg" role="tablist">
      {options.map((option) => (
        <button key={option.id} type="button" role="tab" aria-selected={value === option.id} className={value === option.id ? 'on' : ''} onClick={() => onChange(option.id)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function VirtualList<T>({
  items,
  rowHeight,
  resetKey,
  rowKey,
  render,
}: {
  items: T[]
  rowHeight: number
  resetKey: string
  rowKey: (item: T) => string
  render: (item: T) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [height, setHeight] = useState(640)

  useEffect(() => {
    ref.current?.scrollTo(0, 0)
    setScrollTop(0)
  }, [resetKey])

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const onScroll = () => setScrollTop(element.scrollTop)
    element.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(() => setHeight(element.clientHeight))
    observer.observe(element)
    setHeight(element.clientHeight)
    return () => {
      element.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4)
  const count = Math.ceil(height / rowHeight) + 8
  const slice = items.slice(start, start + count)

  return (
    <div className="vlist" ref={ref}>
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {slice.map((item, index) => (
          <div key={rowKey(item)} style={{ position: 'absolute', top: (start + index) * rowHeight, left: 0, right: 0, height: rowHeight }}>
            {render(item)}
          </div>
        ))}
      </div>
    </div>
  )
}

export function Dialog({
  title,
  children,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <div className="dialog-back" role="presentation" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  )
}
