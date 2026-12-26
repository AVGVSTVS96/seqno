import type { ReactNode } from "react"
import { Icon } from "../Icon.tsx"
import { vars } from "../vars.ts"

export function Sheet({
  title,
  chrome = false,
  className = "",
  children,
}: {
  readonly title: string
  readonly chrome?: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  return (
    <div className={`sheet ${className}`}>
      {chrome && (
        <div className="sheet-bar" aria-hidden="true">
          <Icon name="menu" />
          <Icon name="search" />
          <span />
          <Icon name="dots" />
          <Icon name="sidebar" />
        </div>
      )}
      <p className="sheet-title">{title}</p>
      {children}
    </div>
  )
}

export function Line({
  depth = 0,
  lit = false,
  children,
}: {
  readonly depth?: number
  readonly lit?: boolean
  readonly children: ReactNode
}) {
  return (
    <li className="line" data-lit={lit || undefined} style={vars({ "--depth": depth })}>
      <i className="dot" />
      <span>{children}</span>
    </li>
  )
}

export function PageLink({ children }: { readonly children: string }) {
  return (
    <span className="page-link">
      <i>[[</i>
      <b>{children}</b>
      <i>]]</i>
    </span>
  )
}
