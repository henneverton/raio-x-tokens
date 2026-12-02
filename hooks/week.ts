import type { EngineInterface } from 'claude-code'

import type { Agg, Ranked, WeekReport } from '../types'

/**
 * Lê os históricos de conversa (~/.claude/projects/**.jsonl) e soma o uso de
 * tokens que a API registrou em cada resposta. Guarda um cache por arquivo
 * para só reler o que mudou.
 */

export type U = { in: number; cr: number; cw5: number; cw1: number; out: number; req: number }

export type FileState = {
  size: number
  offset: number
  sessionId: string
  folder: string
  isAgent: boolean
  title?: string
  firstPrompt?: string
  open?: { id: string; key: string; u: U }
  pending: Record<string, string>
  buckets: Record<string, U> // `${hora}|${modelo}`
  tools: Record<string, number> // `${hora}|${ferramenta}`
}

type Cache = { version: 3; files: Record<string, FileState> }

const HOUR = 3_600_000
const CHUNK = 4 * 1024 * 1024

export const emptyU = (): U => ({ in: 0, cr: 0, cw5: 0, cw1: 0, out: 0, req: 0 })
const addU = (a: U, b: U): U => ({
  in: a.in + b.in,
  cr: a.cr + b.cr,
  cw5: a.cw5 + b.cw5,
  cw1: a.cw1 + b.cw1,
  out: a.out + b.out,
  req: a.req + b.req,
})

/** Peso aproximado de custo: leitura de cache 10%, gravação 125%/200%, saída 5×. */
export const weight = (u: U) => u.in + u.cr * 0.1 + u.cw5 * 1.25 + u.cw1 * 2 + u.out * 5
export const raw = (u: U) => u.in + u.cr + u.cw5 + u.cw1 + u.out

const toAgg = (u: U): Agg => ({
  input: u.in,
  cacheRead: u.cr,
  cacheWrite: u.cw5 + u.cw1,
  output: u.out,
  requests: u.req,
  raw: raw(u),
  weight: Math.round(weight(u)),
})

export const newFile = (): FileState => ({
  size: 0,
  offset: 0,
  sessionId: '',
  folder: '',
  isAgent: false,
  pending: {},
  buckets: {},
  tools: {},
})

/** Nome legível da pasta: relativo à pasta do usuário; rascunhos agrupados. */
export const folderName = (cwd: string) => {
  const p = cwd.replace(/\\/g, '/')
  if (/scratch/i.test(p)) return '(chats sem pasta)'
  const home = p.match(/\/Users\/[^/]+\/(.+)$/i) ?? p.match(/\/home\/[^/]+\/(.+)$/)
  if (home?.[1]) return home[1].replace(/\/+$/, '')

  return p.split('/').filter(Boolean).slice(-2).join('/') || p
}

/** mcp__claude-in-chrome__javascript_tool → claude-in-chrome › javascript_tool */
export const toolName = (n: string) => {
  const m = n.match(/^mcp__(.+?)__(.+)$/)

  return m ? `${m[1]} › ${m[2]}` : n
}

function commit(f: FileState) {
  if (!f.open) return
  f.buckets[f.open.key] = addU(f.buckets[f.open.key] ?? emptyU(), f.open.u)
  f.open = undefined
}

const textSize = (c: unknown): number => {
  if (typeof c === 'string') return c.length
  if (!Array.isArray(c)) return 0
  let n = 0
  for (const b of c as { type?: string; text?: string }[]) {
    if (b?.type === 'text' && typeof b.text === 'string') n += b.text.length
    else if (b?.type === 'image') n += 6_000 // ~1.5k tokens por imagem
  }

  return n
}

/** Processa linhas completas de um JSONL de transcrição. Pura, testável. */
export function parseLines(f: FileState, text: string) {
  for (const line of text.split('\n')) {
    if (line.length < 10) continue
    let o: any
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (!o || typeof o !== 'object') continue
    if (o.sessionId && !f.sessionId) f.sessionId = String(o.sessionId)
    if (o.cwd && !f.folder) f.folder = folderName(String(o.cwd))
    if (o.isSidechain === true) f.isAgent = true

    if (o.type === 'custom-title' && o.customTitle) f.title = String(o.customTitle)
    else if (o.type === 'ai-title' && (o.aiTitle || o.title)) f.title ??= String(o.aiTitle ?? o.title)
    else if (o.type === 'summary' && o.summary) f.title ??= String(o.summary)

    const ts = Date.parse(o.timestamp ?? '')
    const hour = Number.isFinite(ts) ? Math.floor(ts / HOUR) : undefined

    if (o.type === 'assistant' && o.message) {
      const m = o.message
      const u = m.usage
      if (u && m.id && hour !== undefined && m.model !== '<synthetic>') {
        if (f.open && f.open.id !== m.id) commit(f)
        const cw = u.cache_creation_input_tokens ?? 0
        const cw1 = Math.min(cw, u.cache_creation?.ephemeral_1h_input_tokens ?? 0)
        f.open = {
          id: String(m.id),
          key: `${hour}|${m.model ?? '?'}`,
          u: {
            in: u.input_tokens ?? 0,
            cr: u.cache_read_input_tokens ?? 0,
            cw5: cw - cw1,
            cw1,
            out: u.output_tokens ?? 0,
            req: 1,
          },
        }
      }
      if (Array.isArray(m.content)) {
        for (const b of m.content) {
          if (b?.type === 'tool_use' && b.id) f.pending[b.id] = String(b.name ?? '?')
        }
      }
    } else if (o.type === 'user' && o.message) {
      const c = o.message.content
      if (typeof c === 'string' && !f.firstPrompt && !o.isMeta && !c.startsWith('<')) {
        f.firstPrompt = c.replace(/\s+/g, ' ').trim().slice(0, 70)
      }
      if (Array.isArray(c) && hour !== undefined) {
        for (const b of c) {
          if (b?.type !== 'tool_result' || !b.tool_use_id) continue
          const name = f.pending[b.tool_use_id] ?? 'outra'
          delete f.pending[b.tool_use_id]
          const key = `${hour}|${name}`
          f.tools[key] = (f.tools[key] ?? 0) + Math.ceil(textSize(b.content) / 4)
        }
      }
    }
  }
}

/** Remove baldes antigos para o cache não crescer. */
function prune(f: FileState, minHour: number) {
  for (const k of Object.keys(f.buckets)) if (Number(k.split('|')[0]) < minHour) delete f.buckets[k]
  for (const k of Object.keys(f.tools)) if (Number(k.split('|')[0]) < minHour) delete f.tools[k]
  const ids = Object.keys(f.pending)
  if (ids.length > 200) for (const id of ids.slice(0, ids.length - 200)) delete f.pending[id]
}

async function readFrom($: EngineInterface, path: string, f: FileState, size: number) {
  const dec = new TextDecoder()
  let carry = new Uint8Array(0)
  let pos = f.offset
  while (pos < size) {
    const length = Math.min(CHUNK, size - pos)
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset: pos, length })
    const got = (Uint8Array as unknown as { fromBase64: (s: string) => Uint8Array }).fromBase64(base64)
    if (got.length === 0) break
    pos += got.length
    const buf = new Uint8Array(carry.length + got.length)
    buf.set(carry)
    buf.set(got, carry.length)
    const nl = buf.lastIndexOf(10)
    if (nl < 0) {
      carry = buf
      continue
    }
    parseLines(f, dec.decode(buf.subarray(0, nl)))
    carry = buf.slice(nl + 1)
  }
  // só avança até a última linha completa; o resto é relido depois
  f.offset = pos - carry.length
  f.size = size
}

export async function configRoot($: EngineInterface) {
  const info = await $.session.info()
  if (info.configRoot) return info.configRoot.replace(/[\\/]+$/, '')
  const parts = info.transcriptPath.split(/[\\/]/)

  return parts.slice(0, -3).join('/')
}

type Found = { path: string; key: string; size: number; mtimeMs: number }

async function listTranscripts($: EngineInterface, projects: string, since: number) {
  const found = new Map<string, Found>()
  const keep = (x: Found) => {
    const old = found.get(x.key)
    if (!old || x.size > old.size) found.set(x.key, x)
  }
  for (const dir of await $.fs.list(projects).catch(() => [])) {
    if (dir.kind !== 'dir') continue
    const base = `${projects}/${dir.name}`
    for (const e of await $.fs.list(base).catch(() => [])) {
      if (e.kind === 'file' && e.name.endsWith('.jsonl') && e.mtimeMs >= since) {
        // a mesma conversa pode estar copiada em duas pastas: fica a maior
        keep({ path: `${base}/${e.name}`, key: e.name, size: e.size, mtimeMs: e.mtimeMs })
      } else if (e.kind === 'dir' && e.mtimeMs >= since) {
        const sub = `${base}/${e.name}/subagents`
        for (const a of await $.fs.list(sub).catch(() => [])) {
          if (a.kind === 'file' && a.name.endsWith('.jsonl') && a.mtimeMs >= since) {
            keep({ path: `${sub}/${a.name}`, key: `${e.name}/${a.name}`, size: a.size, mtimeMs: a.mtimeMs })
          }
        }
      }
    }
  }

  return [...found.values()]
}

const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const dayKey = (ms: number) => {
  const d = new Date(ms)

  return `${DAYS[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
}

const shortModel = (m: string) =>
  m.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-(\d+)-(\d+)$/, ' $1.$2')

function rank(map: Map<string, { u: U; extra?: string; count?: number }>, total: number, n = 8): Ranked[] {
  return [...map]
    .map(([name, v]) => ({
      name,
      raw: raw(v.u),
      weight: Math.round(weight(v.u)),
      share: total > 0 ? Math.round((weight(v.u) / total) * 1000) / 10 : 0,
      detail: v.extra,
      count: v.count,
    }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, n)
}

/** Monta o relatório a partir dos arquivos lidos. Pura, testável. */
export function buildReport(files: FileState[], since: number, now: number): WeekReport {
  const minHour = Math.floor(since / HOUR)
  let total = emptyU()
  const days = new Map<string, U>()
  const folders = new Map<string, { u: U; chats: Set<string> }>()
  const chats = new Map<string, { u: U; folder: string; title?: string; tools: Map<string, number> }>()
  const models = new Map<string, { u: U }>()
  const tools = new Map<string, number>()
  let agents = emptyU()

  // um dia por linha, em ordem, do início da semana até hoje
  const start = Math.max(since, now - 7 * 24 * HOUR)
  const tomorrow = dayKey(now + 24 * HOUR)
  for (let k = 0; k < 9; k++) {
    const key = dayKey(start + k * 24 * HOUR)
    if (key === tomorrow) break
    days.set(key, emptyU())
  }

  for (const f of files) {
    const all = { ...f.buckets }
    if (f.open) all[f.open.key] = addU(all[f.open.key] ?? emptyU(), f.open.u)
    const chatId = f.sessionId || '?'
    const chat: { u: U; folder: string; title?: string; tools: Map<string, number> } = chats.get(chatId) ?? { u: emptyU(), folder: f.folder, tools: new Map() }
    if (!f.isAgent) chat.title = f.title ?? f.firstPrompt ?? chat.title
    if (!chat.folder) chat.folder = f.folder

    for (const [k, u] of Object.entries(all)) {
      const [h, model = '?'] = k.split('|')
      const hour = Number(h)
      if (hour < minHour) continue
      total = addU(total, u)
      if (f.isAgent) agents = addU(agents, u)
      chat.u = addU(chat.u, u)
      const dk = dayKey(hour * HOUR)
      days.set(dk, addU(days.get(dk) ?? emptyU(), u))
      const fo = folders.get(f.folder || '?') ?? { u: emptyU(), chats: new Set<string>() }
      fo.u = addU(fo.u, u)
      fo.chats.add(chatId)
      folders.set(f.folder || '?', fo)
      const mo = models.get(shortModel(model)) ?? { u: emptyU() }
      mo.u = addU(mo.u, u)
      models.set(shortModel(model), mo)
    }
    for (const [k, n] of Object.entries(f.tools)) {
      const [h, name = '?'] = k.split('|')
      if (Number(h) < minHour) continue
      tools.set(toolName(name), (tools.get(toolName(name)) ?? 0) + n)
      chat.tools.set(toolName(name), (chat.tools.get(toolName(name)) ?? 0) + n)
    }
    chats.set(chatId, chat)
  }

  const w = weight(total)
  const topTool = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0]

  return {
    since,
    scannedAt: now,
    total: toAgg(total),
    agents: toAgg(agents),
    days: [...days].map(([name, u]) => ({ name, raw: raw(u), weight: Math.round(weight(u)), share: w > 0 ? Math.round((weight(u) / w) * 1000) / 10 : 0 })),
    folders: rank(
      new Map([...folders].map(([k, v]) => [k, { u: v.u, count: v.chats.size }])),
      w,
    ),
    chats: rank(
      new Map(
        [...chats]
          .filter(([, v]) => v.u.req > 0)
          .map(([k, v]) => [
            `${(v.title ?? k.slice(0, 8)).slice(0, 60)}`,
            { u: v.u, extra: [v.folder, topTool(v.tools) && `mais: ${topTool(v.tools)}`].filter(Boolean).join(' · ') },
          ]),
      ),
      w,
    ),
    models: rank(models, w, 5),
    tools: [...tools]
      .map(([name, tokens]) => ({ name, tokens }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 8),
  }
}

let isScanning = false

/** Lê o que mudou desde a última vez e devolve o relatório da semana. */
export async function scanWeek(
  $: EngineInterface,
  since: number,
  onProgress?: (done: number, of: number) => void,
): Promise<WeekReport | undefined> {
  if (isScanning) return undefined
  isScanning = true
  try {
    const root = await configRoot($)
    const cachePath = `${root}/raio-x-tokens/cache.json`
    let cache: Cache = { version: 3, files: {} }
    try {
      const c = JSON.parse(await $.fs.read(cachePath)) as Cache
      if (c?.version === 3) cache = c
    } catch {
      // sem cache ainda
    }

    const list = await listTranscripts($, `${root}/projects`, since - HOUR)
    const next: Cache = { version: 3, files: {} }
    const minHour = Math.floor(since / HOUR) - 24
    let done = 0
    for (const x of list) {
      let f = cache.files[x.path]
      if (!f || x.size < f.size) f = newFile()
      if (x.size > f.offset) await readFrom($, x.path, f, x.size)
      prune(f, minHour)
      next.files[x.path] = f
      done += 1
      onProgress?.(done, list.length)
    }
    await $.fs.write(cachePath, JSON.stringify(next))

    return buildReport(Object.values(next.files), since, await $.clock.now())
  } finally {
    isScanning = false
  }
}
