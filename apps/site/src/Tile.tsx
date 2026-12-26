import type { ReactNode } from "react"

export function Say({
  id,
  lead,
  children,
  as: Heading = "h2",
}: {
  readonly id?: string
  readonly lead: string
  readonly children?: ReactNode
  readonly as?: "h2" | "h3"
}) {
  return (
    <div className="say">
      <Heading id={id}>{lead}</Heading> {children !== undefined && <p>{children}</p>}
    </div>
  )
}
