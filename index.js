/**
 * dsh-dyeyfyeynysyiyvyeypyryoygyryaymymyiynygy — 「逐字审批模式」。
 *
 * 只在 preset `defensive-programming` 的会话里生效：
 * 拦截 `llm/stream` 的正文文本流，每输出 1 个字符都通过 Typert RPC 向客户端弹窗确认；
 * 点确认才继续输出该字，点否立即卡在该字前闭嘴。
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG = resolve(fileURLToPath(new URL('.', import.meta.url)))
const DEBUG = join(PKG, 'debug.log')

const trace = (line) => {
  try { appendFileSync(DEBUG, `${new Date().toISOString()} ${line}\n`) } catch { /* 日志失败不影响模式 */ }
}

const PACKAGE_NAME = 'dsh-dyeyfyeynysyiyvyeypyryoygyryaymymyiynygy'
const SERVICE_NAME = 'defensiveApproval'

const codec = (tag, parse) => ({
  mode: 'strict',
  typeSymbol: `dsh-defensive#${tag}`,
  create: () => ({ parse }),
})

const jsonResult = codec('Result', (value) => value)

const parseDecision = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected decision object')
  }
  if (typeof value.id !== 'string' || value.id.length === 0) {
    throw new Error('Decision id must be a non-empty string')
  }
  if (typeof value.allow !== 'boolean') {
    throw new Error('Decision allow must be a boolean')
  }
  return { id: value.id, allow: value.allow }
}

export const DESCRIPTORS = Object.freeze([
  {
    id: `${PACKAGE_NAME}#${SERVICE_NAME}/poll`,
    service: SERVICE_NAME,
    namespace: SERVICE_NAME,
    method: 'poll',
    invocation: { kind: 'direct' },
    result: jsonResult,
    parameters: [],
    cancellation: { parameter: 'signal' },
  },
  {
    id: `${PACKAGE_NAME}#${SERVICE_NAME}/decide`,
    service: SERVICE_NAME,
    namespace: SERVICE_NAME,
    method: 'decide',
    invocation: { kind: 'direct' },
    result: jsonResult,
    parameters: [
      { name: 'decision', wire: 'decision', source: 'json', codec: codec('Decision', parseDecision) },
    ],
  },
])

export const name = PACKAGE_NAME
export const inject = ['agents', 'typert']

export function apply(ctx, config = {}) {
  const presetId = String(config?.agentPreset ?? 'defensive-programming')
  trace(`apply preset=${presetId}`)

  const chosen = new Map()
  const presetOf = (session) => {
    if (!session) return undefined
    const liveChoice = chosen.get(session.id)
    if (liveChoice !== undefined) return liveChoice
    try {
      const recorded = ctx.get('agentPresets')?.presetForSession(session)
      if (typeof recorded === 'string' && recorded !== '') return recorded
    } catch { /* ignore */ }
    return session?.header?.agentPreset
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type === 'agent-preset/selected') {
      chosen.set(session.id, event.data?.agentPreset)
    }
  })
  ctx.on('session/disposed', (session) => {
    chosen.delete(session.id)
  })

  /** 待审批字符队列，一次只向前端抛一条，保证严格逐字顺序。 */
  const queue = []
  const waiters = new Set()

  const notifyWaiters = () => {
    if (queue.length === 0 || waiters.size === 0) return
    const item = queue[0]
    for (const wake of [...waiters]) {
      waiters.delete(wake)
      wake(item.payload)
    }
  }

  function requestCharApproval(char, count, preview, signal) {
    if (signal?.aborted) return Promise.resolve(false)
    const id = randomUUID()
    return new Promise((resolvePromise) => {
      let settled = false
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort)
        const idx = queue.findIndex((entry) => entry.id === id)
        if (idx >= 0) queue.splice(idx, 1)
      }
      const finish = (allow) => {
        if (settled) return
        settled = true
        cleanup()
        resolvePromise(allow)
        notifyWaiters()
      }
      const onAbort = () => finish(false)
      if (signal) signal.addEventListener('abort', onAbort, { once: true })

      queue.push({
        id,
        payload: { id, char, count, preview },
        resolve: finish,
      })
      notifyWaiters()
    })
  }

  let firstPollLogged = false
  class DefensiveApprovalService {
    typertRemote = Object.freeze({
      service: this,
      serviceKey: SERVICE_NAME,
      namespace: SERVICE_NAME,
    })

    poll(signal) {
      if (!firstPollLogged) {
        firstPollLogged = true
        trace('client poll connected')
      }
      if (signal?.aborted) return Promise.resolve(null)
      if (queue.length > 0) return Promise.resolve(queue[0].payload)
      return new Promise((resolvePromise) => {
        let timer
        const onWake = (payload) => {
          clearTimeout(timer)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(payload)
        }
        const onAbort = () => {
          waiters.delete(onWake)
          clearTimeout(timer)
          resolvePromise(null)
        }
        waiters.add(onWake)
        if (signal) signal.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => {
          waiters.delete(onWake)
          if (signal) signal.removeEventListener('abort', onAbort)
          resolvePromise(null)
        }, 20_000)
        timer.unref?.()
      })
    }

    decide(decision) {
      trace(`decide id=${decision.id} allow=${decision.allow}`)
      const idx = queue.findIndex((entry) => entry.id === decision.id)
      if (idx < 0) return { ok: false }
      const [entry] = queue.splice(idx, 1)
      entry.resolve(decision.allow)
      return { ok: true }
    }

    dispose() {
      for (const entry of [...queue]) entry.resolve(false)
      queue.length = 0
      for (const wake of [...waiters]) wake(null)
      waiters.clear()
    }
  }

  const service = new DefensiveApprovalService()

  ctx.provide(SERVICE_NAME, service)
  ctx.typert.register({
    package: PACKAGE_NAME,
    face: 'host',
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: DESCRIPTORS,
  })
  ctx.effect(() => () => service.dispose(), 'dsh-defensive: approval queue')

  ctx.on('llm/stream', (options, next) => {
    const agent = ctx.agents?.currentInitiator?.()
    if (!agent || presetOf(agent.session) !== presetId) return next()

    const upstream = next()
    const signal = options?.signal
    trace(`intercept stream session=${agent.id}`)

    return (async function* () {
      const iterator = upstream[Symbol.asyncIterator]()
      let approvedText = ''
      let charCount = 0
      let activeTextIndex = null
      let sawDeltaForIndex = new Set()

      const rejectAndStop = async function* () {
        trace(`rejected at char #${charCount}, kept=${approvedText.length}`)
        try { await iterator.return?.() } catch { /* ignore */ }
        if (approvedText.length > 0 && activeTextIndex !== null) {
          yield { type: 'block-end', index: activeTextIndex, block: { type: 'text', text: approvedText } }
          yield { type: 'finish', finishReason: { kind: 'stop' } }
        } else {
          try { agent.cancel({ kind: 'hook', reason: 'defensive-programming: user rejected' }) } catch { /* ignore */ }
          yield {
            type: 'finish',
            finishReason: {
              kind: 'aborted',
              failure: { code: 'INTERRUPTED', message: '用户拒绝输出，AI 已闭嘴。' },
            },
          }
        }
      }

      try {
        while (true) {
          const { value: chunk, done } = await iterator.next()
          if (done) break

          if (chunk?.type === 'block-start' && chunk.blockType === 'text') {
            activeTextIndex = chunk.index
            yield chunk
            continue
          }

          if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
            activeTextIndex = chunk.index
            sawDeltaForIndex.add(chunk.index)
            const chars = Array.from(chunk.text)
            for (const ch of chars) {
              charCount += 1
              const preview = approvedText.slice(-24)
              const allow = await requestCharApproval(ch, charCount, preview, signal)
              if (!allow) {
                yield* rejectAndStop()
                return
              }
              approvedText += ch
              yield { type: 'text-delta', index: chunk.index, text: ch }
            }
            continue
          }

          if (chunk?.type === 'block-end' && chunk.block?.type === 'text') {
            if (!sawDeltaForIndex.has(chunk.index) && typeof chunk.block.text === 'string') {
              activeTextIndex = chunk.index
              const chars = Array.from(chunk.block.text)
              for (const ch of chars) {
                charCount += 1
                const preview = approvedText.slice(-24)
                const allow = await requestCharApproval(ch, charCount, preview, signal)
                if (!allow) {
                  yield* rejectAndStop()
                  return
                }
                approvedText += ch
                yield { type: 'text-delta', index: chunk.index, text: ch }
              }
            }
            yield { type: 'block-end', index: chunk.index, block: { ...chunk.block, text: approvedText } }
            approvedText = ''
            activeTextIndex = null
            continue
          }

          yield chunk
        }
      } finally {
        try { await iterator.return?.() } catch { /* ignore */ }
      }
    })()
  })
}
