import { expect, mock, test } from 'claude-code/testing'

import { advise, emptyUsage } from '../hooks/advice'
import { buildReport, newFile, parseLines } from '../hooks/week'
import type { Snapshot } from '../types'

const PANE = {
  plugin: 'raio-x-tokens',
  component: 'Pane',
  requestId: 'raio-x-tokens',
  props: {
    title: 'Raio-X de Tokens',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('o painel abre na aba Semana em todas as superfícies', async $ => {
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /Limites do plano/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /Lendo históricos/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('as regras geram sugestões a partir dos números', async () => {
  const snap: Snapshot = {
    tokens: 150_000,
    window: 200_000,
    percent: 75,
    missCauses: ['ttl_expired_5m'],
    categories: [],
    tools: [{ name: 'Read', callTokens: 500, resultTokens: 40_000 }],
    mcpServers: [{ name: 'github', tokens: 18_000 }],
    memory: [{ name: 'proj/CLAUDE.md', tokens: 6_000 }],
    attachments: [],
    messages: { toolCalls: 2_000, toolResults: 40_000, assistant: 5_000, user: 3_000, attachments: 0 },
  }
  const text = advise(snap, emptyUsage()).map(t => t.text).join('\n')

  expect(text).toMatch(/Contexto em 75%/)
  expect(text).toMatch(/github/)
  expect(text).toMatch(/5 min/)
})

test('o histórico vira relatório por pasta, chat, ferramenta e modelo', async () => {
  const ts = '2026-12-02T10:00:00.000Z'
  const now = Date.parse(ts) + 60_000
  const usage = { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 50 }
  const lines = [
    { type: 'custom-title', customTitle: 'Meu chat', sessionId: 's1' },
    { type: 'user', sessionId: 's1', cwd: 'C:/Users/x/Documents/meu-projeto', timestamp: ts, message: { content: 'olá' } },
    // a mesma resposta aparece em duas linhas: conta uma vez
    { type: 'assistant', sessionId: 's1', timestamp: ts, message: { id: 'm1', model: 'claude-opus-5-5', usage, content: [{ type: 'text', text: 'x' }] } },
    { type: 'assistant', sessionId: 's1', timestamp: ts, message: { id: 'm1', model: 'claude-opus-5-5', usage, content: [{ type: 'tool_use', id: 't1', name: 'Read' }] } },
    { type: 'user', sessionId: 's1', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a'.repeat(400) }] } },
    { type: 'assistant', sessionId: 's1', timestamp: ts, message: { id: 'm2', model: 'claude-opus-5-5', usage, content: [] } },
  ]
  const f = newFile()
  parseLines(f, lines.map(l => JSON.stringify(l)).join('\n'))
  const rep = buildReport([f], now - 7 * 86_400_000, now)

  expect(rep.total.requests).toBe(2)
  expect(rep.total.raw).toBe(2 * 1260)
  expect(rep.folders[0]?.name).toBe('Documents/meu-projeto')
  expect(rep.chats[0]?.name).toBe('Meu chat')
  expect(rep.tools[0]).toEqual({ name: 'Read', tokens: 100 })
  expect(rep.models[0]?.name).toBe('opus 5.5')
})

const BAND = {
  plugin: 'raio-x-tokens',
  component: 'AbovePrompt',
  requestId: 'band',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 140,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

test('a faixa mostra o aviso inicial e os botões Painel e Hide em todas as superfícies', async $ => {
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: /Tokens/ })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: /aguardando|lendo/ })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'open' })).toBeTruthy()
    expect((await ui.find({ type: 'Button', key: 'hide' }))?.props.label).toBe('Hide')
    await ui.unmount()
  }
})

test('Hide esconde a faixa', async $ => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'hide' })
  await ui.unmount()
  const again = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await again.find({ type: 'Button', key: 'hide' })).toBeFalsy()
  await again.unmount()
})

import type { WeekReport } from '../types'


const agg = { input: 10, cacheRead: 9000, cacheWrite: 500, output: 400, requests: 30, raw: 9910, weight: 3535 }
const r = (name: string, share: number) => ({ name, raw: 1000, weight: share * 10, share, detail: 'meu-app · mais: Bash', count: 2 })
const REP: WeekReport = {
  since: 0,
  scannedAt: 0,
  total: agg,
  agents: { ...agg, requests: 0 },
  days: [r('seg 01/12', 40), r('ter 02/12', 60)],
  folders: [r('meu-app', 58), r('Documents/site', 15)],
  chats: [r('Corrigir página de login', 45)],
  models: [r('opus 5.5', 74)],
  tools: [{ name: 'Bash', tokens: 136_000 }],
}

test('faixa e painel cheios desenham em todas as superfícies', async ($, on) => {
  let current = 'semana'
  const LIM = [
    { kind: 'seven_day', percentUsed: 34, resetsAt: '2026-12-04T10:00:00Z' },
    { kind: 'five_hour', percentUsed: 82, resetsAt: '2026-12-02T14:00:00Z' },
  ]
  // o estado salvo, como o engine o devolveria
  on('state.get', (_, e) => {
    const key = (e as { key: string }).key
    if (key === 'limits') return { value: { value: { shape: 'limits-1', value: LIM }, version: 1 } }
    if (key === 'week') return { value: { value: { shape: 'week-1', value: REP }, version: 1 } }
    if (key === 'tab') return { value: { value: current, version: 1 } }

    return { value: { value: undefined, version: 0 } }
  })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const b = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, maxRows: 6 } })
    const bandText = (await b.find({ type: 'Box' }))?.text ?? ''
    expect(bandText).toMatch(/66% livre/)
    expect(bandText).toMatch(/meu-app/)
    await b.unmount()

    current = 'semana'
    const p = await $.ui.mount({ ...PANE, surface })
    expect((await p.find({ type: 'Box' }))?.text ?? '').toMatch(/34% usado/)
    expect((await p.find({ type: 'Box' }))?.text ?? '').toMatch(/Corrigir página/)
    await p.unmount()

    current = 'conversa'
    const c = await $.ui.mount({ ...PANE, surface })
    expect((await c.find({ type: 'Box' }))?.text ?? '').toMatch(/Sugestões para reduzir/)
    await c.unmount()
  }
})

test('uma conversa nova já mostra a semana medida por outra conversa', async ($, on) => {
  mock.clock(on)
  // o que outra conversa guardou: limites que ainda não renovaram
  mock.store(on, {
    limits: [{ kind: 'seven_day', percentUsed: 68, resetsAt: '2099-12-05T09:00:00Z' }],
  })
  on('command.register', () => ({ value: { command: 'tokens' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, maxRows: 6 } })
  const text = (await ui.find({ type: 'Box' }))?.text ?? ''
  expect(text).toMatch(/68%/)
  expect(text).toMatch(/32% livre/)
  await ui.unmount()
})
