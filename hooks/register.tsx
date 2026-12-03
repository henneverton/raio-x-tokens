import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Limit, Named, Snapshot, Totals, WeekReport } from '../types'
import { emptyUsage, sumTotals } from './advice'
import { band, chatTab, paneHeader, weekTab } from './ui'
import type { Els } from './ui'
import { scanWeek } from './week'

const PANE = 'raio-x-tokens'
const TITLE = 'Raio-X de Tokens'
const DAY = 24 * 3_600_000

// Mude a tag de shape quando o formato dos dados mudar: valores antigos são descartados.

const usage = atom({ plugin: 'raio-x-tokens', key: 'usage' } as const, emptyUsage(), { shape: 'usage-1' })
const snapshot = atom({ plugin: 'raio-x-tokens', key: 'snapshot' } as const, null, { shape: 'snapshot-1' })
const week = atom({ plugin: 'raio-x-tokens', key: 'week' } as const, null, { shape: 'week-1' })
const limits = atom({ plugin: 'raio-x-tokens', key: 'limits' } as const, [], { shape: 'limits-1' })
const scan = atom({ plugin: 'raio-x-tokens', key: 'scan' } as const, { done: 0, of: 0, isRunning: false }, { shape: 'scan-1' })
const tab = atom({ plugin: 'raio-x-tokens', key: 'tab' } as const, 'semana')
// tokens de cada um dos últimos prompts, para o mini gráfico da faixa
const bandHidden = atom({ plugin: 'raio-x-tokens', key: 'bandHidden' } as const, false)
const recent = atom({ plugin: 'raio-x-tokens', key: 'recent' } as const, [], { shape: 'recent-1' })

async function openPane($: EngineInterface) {
  await update($, tab, () => 'semana')
  await $.ui.open({ id: PANE, title: TITLE })
}

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).slice(-2).join('/')

async function saveLimits($: EngineInterface, list: readonly Limit[]) {
  if (list.length === 0) return
  const clean = list.map(l => ({ kind: l.kind, percentUsed: l.percentUsed, resetsAt: l.resetsAt }))
  await update($, limits, () => clean)
  // os limites são da conta, não da conversa: ficam guardados para todas as conversas
  await $.store.set('limits', clean)
}

/** Uma janela cuja renovação já passou não vale mais. */
const isCurrent = (l: Limit, now: number) => {
  const reset = l.resetsAt ? Date.parse(l.resetsAt) : NaN

  return !Number.isFinite(reset) || reset > now
}

/** Carrega o que outra conversa já mediu (limites e relatório da semana). */
async function loadShared($: EngineInterface) {
  const now = await $.clock.now()
  const saved = (await $.store.get('limits')) as Limit[] | undefined
  if (Array.isArray(saved)) {
    // o guardado é sempre a leitura mais recente de qualquer conversa, esta inclusive
    const list = saved.filter(l => isCurrent(l, now))
    if (list.length > 0) await update($, limits, () => list)
  }
  const rep = (await $.store.get('week')) as WeekReport | undefined
  const mine = await read($, week)
  if (rep && typeof rep === 'object' && (!mine || rep.scannedAt > mine.scannedAt)) await update($, week, () => rep)
}

async function refresh($: EngineInterface) {
  const u = await $.session.usage({ breakdown: 'summary' })
  const b = u.context.breakdown
  const mb = b?.messageBreakdown
  await saveLimits($, u.rateLimits)

  const servers = new Map<string, number>()
  for (const t of b?.mcpTools ?? []) {
    if (t.isLoaded) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens)
  }
  const byTokens = (a: Named, c: Named) => c.tokens - a.tokens

  const snap: Snapshot = {
    tokens: u.context.tokens,
    window: u.context.window,
    percent: u.context.percent,
    usd: u.cost?.usd,
    isCacheWarm: u.promptCache?.isWarm,
    missCauses: [...(u.promptCache?.lastMissCauses ?? [])].filter(c => c !== 'unknown'),
    categories: (b?.categories ?? [])
      .filter(c => c.kind === 'used' && c.tokens > 0)
      .map(c => ({ name: c.name, tokens: c.tokens }))
      .sort(byTokens),
    tools: [...(mb?.toolCallsByType ?? [])]
      .map(t => ({ name: t.name, callTokens: t.callTokens, resultTokens: t.resultTokens }))
      .sort((a, c) => c.resultTokens + c.callTokens - (a.resultTokens + a.callTokens)),
    mcpServers: [...servers].map(([name, tokens]) => ({ name, tokens })).sort(byTokens),
    memory: (b?.memoryFiles ?? []).map(m => ({ name: baseName(m.path), tokens: m.tokens })).sort(byTokens),
    attachments: [...(mb?.attachmentsByType ?? [])].sort(byTokens),
    skills: b?.skills ? { total: b.skills.totalSkills, tokens: b.skills.tokens } : undefined,
    messages: {
      toolCalls: mb?.toolCallTokens ?? 0,
      toolResults: mb?.toolResultTokens ?? 0,
      assistant: mb?.assistantMessageTokens ?? 0,
      user: mb?.userMessageTokens ?? 0,
      attachments: mb?.attachmentTokens ?? 0,
    },
  }
  await update($, snapshot, () => snap)
}

/** Início da semana do plano: renovação da janela de 7 dias menos 7 dias. */
async function weekStart($: EngineInterface) {
  const now = await $.clock.now()
  const weekly = (await read($, limits)).find(l => l.kind === 'seven_day')
  const reset = weekly?.resetsAt ? Date.parse(weekly.resetsAt) : NaN

  return Number.isFinite(reset) && reset > now ? reset - 7 * DAY : now - 7 * DAY
}

async function rescan($: EngineInterface) {
  await update($, scan, s => ({ ...s, isRunning: true, error: undefined }))
  try {
    let last = 0
    const report = await scanWeek($, await weekStart($), (done, of) => {
      // atualiza o progresso a cada 10 arquivos
      if (done - last >= 10 || done === of) {
        last = done
        void update($, scan, () => ({ done, of, isRunning: true }))
      }
    })
    if (report) {
      await update($, week, () => report)
      await $.store.set('week', report)
    }
    await update($, scan, s => ({ ...s, isRunning: false }))
  } catch (err) {
    await update($, scan, s => ({ ...s, isRunning: false, error: String(err).slice(0, 200) }))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'tokens',
      description: 'Abre o Raio-X de Tokens: limites, semana, pastas, chats e dicas',
    })
    // a faixa já abre com os limites e a semana que outra conversa mediu
    await loadShared($).catch(() => undefined)
    // e acompanha o que as outras conversas medem, a cada minuto
    $.clock.every(60_000, () => void loadShared($).catch(() => undefined))
    // a leitura dos históricos roda em segundo plano e se repete a cada 10 min
    $.clock.after(2_000, () => void rescan($))
    $.clock.every(10 * 60_000, () => void rescan($))

    return next(e)
  })

  on('command.run', { command: 'tokens' }, async $ => {
    await update($, bandHidden, () => false)
    await refresh($)
    await $.ui.open({ id: PANE, title: TITLE })
    void rescan($)

    return { text: 'Raio-X de Tokens aberto e atualizado.' }
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await saveLimits($, e.rateLimits)

    return next(e)
  })

  // Cada requisição ao modelo: soma o uso real informado pela API.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    const used = r.usage
    if (used) {
      const t: Totals = {
        input: used.input_tokens,
        cacheRead: used.cache_read_input_tokens,
        cacheWrite: used.cache_creation_input_tokens,
        output: used.output_tokens,
        requests: 1,
      }
      const isHigh = e.effort === 'high' || e.effort === 'xhigh' || e.effort === 'max'
      await update($, usage, u => {
        const found = u.byModel.find(x => x.model === used.model)
        const byModel = found
          ? u.byModel.map(x => (x === found ? { ...x, totals: sumTotals(x.totals, t) } : x))
          : [...u.byModel, { model: used.model, totals: t }]

        return {
          main: e.agentId ? u.main : sumTotals(u.main, t),
          agents: e.agentId ? sumTotals(u.agents, t) : u.agents,
          byModel,
          highEffortSteps: u.highEffortSteps + (isHigh ? 1 : 0),
        }
      })
    }

    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) {
      const u = e.usage
      if (u) {
        const spent = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens + u.output_tokens
        await update($, recent, list => [...list, spent].slice(-12))
      }
      await refresh($)
    }

    return r
  })

  // ───────────── FAIXA ACIMA DO PROMPT (ribbon): resumo da SEMANA ─────────────
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || (await read($, bandHidden))) return next(e)
    const E = $.ui.resolve(e) as unknown as Els

    return band(
      E,
      { cols: e.props.bodyColumns, maxRows: e.props.maxRows, isCollapsed: e.props.isCollapsed },
      { lim: await read($, limits), rep: await read($, week), st: await read($, scan) },
      { open: () => openPane($), hide: () => update($, bandHidden, () => true) },
    )
  })

  // ───────────── PAINEL ─────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const E = $.ui.resolve(e) as unknown as Els
    const width = Math.max(24, e.props.bodyColumns ?? 40)
    const current = await read($, tab)
    const header = paneHeader(E, current, await read($, bandHidden), {
      semana: () => update($, tab, () => 'semana'),
      conversa: () => update($, tab, () => 'conversa'),
      refresh: async () => {
        await refresh($)
        await rescan($)
      },
      showBand: () => update($, bandHidden, () => false),
    })
    const body =
      current === 'semana'
        ? weekTab(E, width, { lim: await read($, limits), rep: await read($, week), st: await read($, scan) })
        : chatTab(E, width, { snap: await read($, snapshot), u: await read($, usage) })

    return (
      <E.Box flexDirection="column">
        {header}
        {body}
      </E.Box>
    )
  })
}
