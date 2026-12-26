import { defineConfig } from "@playwright/test"
import { baseURL, externalUrl, managedServer } from "./src/env.ts"

const ci = process.env["CI"] !== undefined

const config = defineConfig({
  testDir: "flows",
  testMatch: "*.e2e.ts",
  workers: ci ? 2 : 1,
  fullyParallel: true,
  forbidOnly: ci,
  reporter: ci ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    channel: "chrome",
    headless: true,
    screenshot: ci ? "only-on-failure" : "on",
    trace: "retain-on-failure",
  },
})

if (externalUrl === undefined) {
  config.webServer = managedServer
}

export default config
