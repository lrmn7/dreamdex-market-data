import { handleApi } from './api'
import { cleanup, generateReport, ingest } from './jobs'
import type { Env } from './types'

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) return handleApi(request, env)
    return env.ASSETS.fetch(request)
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const task = controller.cron === '* * * * *'
      ? ingest(env, controller.scheduledTime)
      : controller.cron === '5 0 * * *'
        ? Promise.all([generateReport(env, 'daily', controller.scheduledTime), cleanup(env, controller.scheduledTime)])
        : generateReport(env, 'weekly', controller.scheduledTime)
    ctx.waitUntil(task)
  },
}
