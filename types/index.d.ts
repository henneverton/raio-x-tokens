export type Totals = {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  requests: number
}

export type Usage = {
  main: Totals
  agents: Totals
  byModel: { model: string; totals: Totals }[]
  highEffortSteps: number
}

export type Named = { name: string; tokens: number }

export type Snapshot = {
  tokens?: number
  window: number
  percent?: number
  usd?: number
  isCacheWarm?: boolean
  missCauses: string[]
  categories: Named[]
  tools: { name: string; callTokens: number; resultTokens: number }[]
  mcpServers: { name: string; tokens: number }[]
  memory: Named[]
  attachments: Named[]
  skills?: { total: number; tokens: number }
  messages: {
    toolCalls: number
    toolResults: number
    assistant: number
    user: number
    attachments: number
  }
}

/** Soma de uso: tokens crus e peso aproximado de custo. */
export type Agg = Totals & { raw: number; weight: number }

export type Ranked = {
  name: string
  raw: number
  weight: number
  /** % do peso da semana */
  share: number
  detail?: string
  count?: number
}

export type WeekReport = {
  since: number
  scannedAt: number
  total: Agg
  agents: Agg
  days: Ranked[]
  folders: Ranked[]
  chats: Ranked[]
  models: Ranked[]
  tools: Named[]
}

export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

export type Scan = { done: number; of: number; isRunning: boolean; error?: string }

declare module 'claude-code' {
  interface PluginState {
    'raio-x-tokens': {
      usage: Shaped<Usage>
      snapshot: Shaped<Snapshot | null>
      week: Shaped<WeekReport | null>
      limits: Shaped<Limit[]>
      scan: Shaped<Scan>
      tab: 'semana' | 'conversa'
      recent: Shaped<number[]>
      bandHidden: boolean
    }
  }
}
