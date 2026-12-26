import type { CDPSession, Page } from "@playwright/test"
import { Option, Schema } from "effect"

const exception = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      method: Schema.Literal("Runtime.exceptionThrown"),
      params: Schema.Struct({
        exceptionDetails: Schema.Struct({
          text: Schema.String,
          exception: Schema.optionalKey(
            Schema.Struct({
              description: Schema.optionalKey(Schema.String),
              value: Schema.optionalKey(Schema.Json),
            }),
          ),
        }),
      }),
    }),
  ),
)

export const watchWorkerErrors = async (session: CDPSession, page: Page, errors: string[]) => {
  const tab = await page.context().newCDPSession(page)
  const { targetInfo } = await tab.send("Target.getTargetInfo")
  await tab.detach()

  session.on("Target.receivedMessageFromTarget", ({ message }) => {
    const event = exception(message)

    if (Option.isSome(event)) {
      const details = event.value.params.exceptionDetails
      const cause = details.exception?.description ?? JSON.stringify(details.exception?.value)
      errors.push(`${details.text} ${cause ?? ""}`.trim())
    }
  })

  const attach = async (targetId: string) => {
    try {
      const { sessionId } = await session.send("Target.attachToTarget", { targetId })

      await session.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({ id: 1, method: "Runtime.enable" }),
      })
    } catch (error) {
      errors.push(`Could not monitor SharedWorker: ${String(error)}`)
    }
  }

  session.on("Target.targetCreated", ({ targetInfo: worker }) => {
    if (worker.browserContextId === targetInfo.browserContextId) {
      void attach(worker.targetId)
    }
  })

  await session.send("Target.setDiscoverTargets", {
    discover: true,
    filter: [{ type: "shared_worker" }],
  })
}
