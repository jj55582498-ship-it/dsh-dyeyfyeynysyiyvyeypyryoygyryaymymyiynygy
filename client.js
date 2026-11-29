window.__ModuleLoader__.load({
  id: 'dsh-dyeyfyeynysyiyvyeypyryoygyryaymymyiynygy',
  factory: () => {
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
      return value
    }

    const DESCRIPTORS = Object.freeze([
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

    function displayChar(ch) {
      if (ch === '\n') return '↵（换行）'
      if (ch === '\r') return '↵（回车）'
      if (ch === '\t') return '⇥（Tab）'
      if (ch === ' ') return '␣（空格）'
      return ch
    }

    function showApprovalModal(req) {
      return new Promise((resolve) => {
        const overlay = document.createElement('div')
        overlay.setAttribute('role', 'dialog')
        overlay.setAttribute('aria-modal', 'true')
        overlay.style.cssText = [
          'position:fixed', 'inset:0', 'z-index:2147483647',
          'display:flex', 'align-items:center', 'justify-content:center',
          'background:rgba(10,12,18,0.58)', 'backdrop-filter:blur(4px)',
          'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif',
        ].join(';')

        const card = document.createElement('div')
        card.style.cssText = [
          'width:min(400px,90vw)', 'border-radius:14px', 'padding:20px 22px',
          'background:var(--bg-elevated, #1b1f2a)', 'color:var(--text-primary, #f1f5f9)',
          'border:1px solid rgba(148,163,184,0.22)',
          'box-shadow:0 20px 50px rgba(0,0,0,0.45)',
        ].join(';')

        const title = document.createElement('div')
        title.textContent = '⚠️ 逐字审批 · C:\\为Y了Y安Y全Y [Y/n]'
        title.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:10px;color:#fbbf24;'

        const sub = document.createElement('div')
        sub.textContent = `AI 请求输出第 ${req.count} 个字符：`
        sub.style.cssText = 'font-size:13px;opacity:0.85;margin-bottom:10px;'

        const charBox = document.createElement('div')
        charBox.textContent = displayChar(req.char)
        charBox.style.cssText = [
          'font-size:28px', 'font-weight:700', 'text-align:center',
          'padding:14px 12px', 'border-radius:10px', 'margin-bottom:12px',
          'background:rgba(15,23,42,0.7)', 'border:1px solid rgba(251,191,36,0.35)',
          'color:#fff', 'word-break:break-all',
        ].join(';')

        const preview = document.createElement('div')
        preview.textContent = req.preview ? `前文：…${req.preview}` : '（句首第 1 个字符）'
        preview.style.cssText = 'font-size:12px;opacity:0.65;margin-bottom:16px;white-space:pre-wrap;word-break:break-all;'

        const actions = document.createElement('div')
        actions.style.cssText = 'display:flex;gap:10px;justify-content:flex-end;'

        const denyBtn = document.createElement('button')
        denyBtn.type = 'button'
        denyBtn.textContent = '否 · 立即闭嘴 (Esc)'
        denyBtn.style.cssText = [
          'padding:8px 14px', 'border-radius:8px', 'cursor:pointer', 'font-size:13px',
          'border:1px solid rgba(248,113,113,0.4)', 'background:rgba(127,29,29,0.35)',
          'color:#fecaca',
        ].join(';')

        const allowBtn = document.createElement('button')
        allowBtn.type = 'button'
        allowBtn.textContent = '确认输出 (Enter)'
        allowBtn.style.cssText = [
          'padding:8px 16px', 'border-radius:8px', 'cursor:pointer', 'font-size:13px', 'font-weight:600',
          'border:none', 'background:#3b82f6', 'color:#fff',
        ].join(';')

        let closed = false
        const settle = (allow) => {
          if (closed) return
          closed = true
          window.removeEventListener('keydown', onKey, true)
          overlay.remove()
          resolve(allow)
        }
        const onKey = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.stopPropagation()
            settle(true)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            settle(false)
          }
        }
        allowBtn.addEventListener('click', () => settle(true))
        denyBtn.addEventListener('click', () => settle(false))
        window.addEventListener('keydown', onKey, true)

        actions.append(denyBtn, allowBtn)
        card.append(title, sub, charBox, preview, actions)
        overlay.append(card)
        document.body.append(overlay)
        allowBtn.focus()
      })
    }

    return {
      name: PACKAGE_NAME,
      inject: ['remote'],
      async apply(ctx) {
        const remote = ctx.get('remote')
        if (!remote) {
          console.warn('[dsh-defensive] remote service unavailable')
          return
        }
        try {
          await remote.$mount({ package: PACKAGE_NAME, descriptors: DESCRIPTORS })
        } catch (err) {
          console.warn('[dsh-defensive] remote.$mount failed:', err)
          return
        }
        const api = ctx.get(`remote.${SERVICE_NAME}`)
        if (!api) {
          console.warn(`[dsh-defensive] remote.${SERVICE_NAME} not found after mount`)
          return
        }

        const controller = new AbortController()
        let disposed = false
        ctx.effect(() => () => {
          disposed = true
          controller.abort()
        })

        ;(async () => {
          while (!disposed) {
            try {
              const res = await api.poll(controller.signal)
              if (res && typeof res === 'object' && 'ok' in res && !res.ok) {
                console.warn('[dsh-defensive] poll error:', res.error)
                if (!disposed) await new Promise((r) => setTimeout(r, 800))
                continue
              }
              const req = res && typeof res === 'object' && 'ok' in res ? res.value : res
              if (!req || !req.id) {
                if (!disposed) await new Promise((r) => setTimeout(r, 150))
                continue
              }
              const allow = await showApprovalModal(req)
              if (!disposed) await api.decide({ id: req.id, allow })
            } catch (err) {
              console.warn('[dsh-defensive] loop error:', err)
              if (!disposed) await new Promise((r) => setTimeout(r, 800))
            }
          }
        })()
      },
    }
  },
})
