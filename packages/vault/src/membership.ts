import { Schema } from "effect"
import { DeviceId } from "@seqno/domain"

export const Member = Schema.Struct({
  device: DeviceId,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  removed: Schema.Boolean,
})

export type Member = typeof Member.Type

export const membership = (me: DeviceId) => {
  const known = new Map<DeviceId, Member>()

  const include = (device: DeviceId) => {
    if (!known.has(device)) {
      known.set(device, { device, revision: 0, removed: false })
    }
  }

  const hear = (members: readonly Member[]) => {
    for (const member of members) {
      const previous = known.get(member.device)

      if (
        previous === undefined ||
        member.revision > previous.revision ||
        (member.revision === previous.revision && !member.removed)
      ) {
        known.set(member.device, member)
      }
    }
  }

  const setRemoved = (device: DeviceId, removed: boolean) => {
    const current = known.get(device)

    if (current !== undefined && current.removed !== removed && !(removed && device === me)) {
      known.set(device, { device, revision: current.revision + 1, removed })
    }
  }

  include(me)

  return {
    include,
    hear,
    setRemoved,
    all: () => [...known.values()].toSorted((a, b) => (a.device < b.device ? -1 : 1)),
    removed: (device: DeviceId) => known.get(device)?.removed === true,
  }
}
