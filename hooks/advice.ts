import type { Snapshot, Totals, Usage } from '../types'

export type Tip = { level: 'alta' | 'media' | 'baixa'; text: string }

export const emptyTotals = (): Totals => ({
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  requests: 0,
})

export const emptyUsage = (): Usage => ({
  main: emptyTotals(),
  agents: emptyTotals(),
  byModel: [],
  highEffortSteps: 0,
})

export const sumTotals = (a: Totals, b: Totals): Totals => ({
  input: a.input + b.input,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  output: a.output + b.output,
  requests: a.requests + b.requests,
})

export const allInput = (t: Totals) => t.input + t.cacheRead + t.cacheWrite

export const fmt = (n: number | undefined): string => {
  if (n === undefined) return '—'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`

  return `${Math.round(n)}`
}

const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : 0

const TOOL_TIPS: { match: (name: string) => boolean; tip: string }[] = [
  {
    match: n => n === 'Read',
    tip: 'peça leitura de trechos (offset/limit) ou use Grep para achar a linha antes de ler o arquivo inteiro',
  },
  {
    match: n => n === 'Bash' || n === 'PowerShell',
    tip: 'saídas longas de comandos: filtre (| head, | Select-Object -First 50, --quiet) ou redirecione para arquivo',
  },
  {
    match: n => n === 'Grep' || n === 'Glob',
    tip: 'buscas amplas: use padrões/globs mais específicos e limite resultados (head_limit)',
  },
  {
    match: n => /get_page_text|read_page|WebFetch|web-fetch/i.test(n),
    tip: 'páginas web inteiras entram no contexto: peça só a seção necessária',
  },
  {
    match: n => /computer|screenshot|zoom/i.test(n),
    tip: 'capturas de tela custam caro: prefira ler a página como texto (read_page/find)',
  },
  {
    match: n => n === 'Agent' || n === 'Task',
    tip: 'peça aos subagentes relatórios curtos — o relatório inteiro volta para o contexto principal',
  },
  {
    match: n => n.startsWith('mcp__'),
    tip: 'respostas de ferramentas MCP grandes: peça filtros/limites na própria chamada',
  },
]

const CAUSES: Record<string, string> = {
  ttl_expired_5m:
    'uma pausa de mais de 5 min expirou o cache — o pedido seguinte regravou tudo (gravar cache custa 1,25× a entrada normal)',
  ttl_expired_1h: 'uma pausa de mais de 1 h expirou o cache',
  model_changed: 'troca de modelo no meio da conversa invalida o cache',
  tools_changed:
    'ferramentas mudaram (MCP/plugin conectado ou desconectado) e o cache foi refeito',
  system_prompt_changed: 'o prompt de sistema mudou e o cache foi refeito',
  effort_changed: 'mudar o esforço (effort) invalidou o cache',
  fast_mode_changed: 'ligar/desligar o modo rápido invalidou o cache',
  messages_rewritten:
    'a conversa foi reescrita (compactação ou limpeza) e precisou ser regravada no cache',
  thinking_mode_changed: 'mudança no modo de raciocínio invalidou o cache',
}

export const explainCause = (c: string) => CAUSES[c] ?? c

/** Regras simples que transformam os números em sugestões práticas. */
export function advise(s: Snapshot | null, u: Usage): Tip[] {
  const tips: Tip[] = []
  const total = sumTotals(u.main, u.agents)

  if (s?.percent !== undefined) {
    if (s.percent >= 70) {
      tips.push({
        level: 'alta',
        text: `Contexto em ${s.percent}%: cada mensagem reenvia ~${fmt(s.tokens)} tokens. Use /compact para resumir ou /clear ao trocar de assunto.`,
      })
    } else if (s.percent >= 40) {
      tips.push({
        level: 'media',
        text: `Contexto em ${s.percent}%. Ao terminar esta tarefa, comece outra com /clear em vez de continuar nesta conversa.`,
      })
    }
  }

  if (s) {
    const m = s.messages
    const msgTotal =
      m.toolCalls + m.toolResults + m.assistant + m.user + m.attachments
    const top = s.tools[0]

    if (top && msgTotal > 5_000 && pct(m.toolResults, msgTotal) >= 40) {
      const rule = TOOL_TIPS.find(t => t.match(top.name))
      tips.push({
        level: 'alta',
        text: `Resultados de ferramentas são ${pct(m.toolResults, msgTotal)}% das mensagens; o maior é ${top.name} (${fmt(top.resultTokens)}). ${rule ? `Dica: ${rule.tip}.` : ''}`,
      })
    }

    const mcp = s.mcpServers.reduce((n, x) => n + x.tokens, 0)
    if (mcp >= 5_000) {
      const names = s.mcpServers
        .slice(0, 3)
        .map(x => `${x.name} (${fmt(x.tokens)})`)
        .join(', ')
      tips.push({
        level: mcp >= 15_000 ? 'alta' : 'media',
        text: `Esquemas de ferramentas MCP ocupam ${fmt(mcp)} tokens em toda requisição: ${names}. Desative servidores que não usa nesta sessão.`,
      })
    }

    const mem = s.memory.reduce((n, x) => n + x.tokens, 0)
    if (mem >= 4_000) {
      tips.push({
        level: 'media',
        text: `Arquivos de memória/CLAUDE.md somam ${fmt(mem)} tokens enviados em toda requisição. Enxugue o maior: ${s.memory[0]?.name ?? ''}.`,
      })
    }

    if (s.skills && s.skills.tokens >= 3_000) {
      tips.push({
        level: 'baixa',
        text: `A lista de ${s.skills.total} skills custa ${fmt(s.skills.tokens)} tokens por requisição. Desative plugins/skills que você não usa.`,
      })
    }

    if (m.attachments >= 8_000) {
      const a = s.attachments[0]
      tips.push({
        level: 'media',
        text: `Anexos (arquivos @mencionados, lembretes, imagens) somam ${fmt(m.attachments)}${a ? `; o maior é "${a.name}"` : ''}. Mencione só os arquivos necessários.`,
      })
    }

    for (const c of s.missCauses) {
      tips.push({ level: 'media', text: `Cache perdido: ${explainCause(c)}.` })
    }
  }

  if (total.requests >= 4) {
    const hit = pct(total.cacheRead, allInput(total))
    if (hit < 60) {
      tips.push({
        level: 'media',
        text: `Só ${hit}% da entrada veio do cache (leitura de cache custa 10% do preço). Evite pausas longas no meio da tarefa e trocas de modelo/MCP durante a conversa.`,
      })
    }
  }

  const agentShare = pct(
    allInput(u.agents) + u.agents.output,
    allInput(total) + total.output,
  )
  if (u.agents.requests > 0 && agentShare >= 40) {
    tips.push({
      level: 'media',
      text: `Subagentes consumiram ${agentShare}% dos tokens. Cada um recarrega o contexto do sistema: use menos agentes em paralelo ou faça buscas simples você mesmo.`,
    })
  }

  if (u.highEffortSteps >= 5 && pct(total.output, allInput(total) + total.output) >= 5) {
    tips.push({
      level: 'baixa',
      text: `${u.highEffortSteps} etapas rodaram com esforço alto/máximo; o raciocínio conta como saída (o token mais caro). Para tarefas simples use /effort medium ou low.`,
    })
  }

  const opus = u.byModel.find(x => /opus/i.test(x.model))
  if (opus && opus.totals.requests >= 10) {
    tips.push({
      level: 'baixa',
      text: 'A maior parte roda em Opus. Para edições simples e buscas, Sonnet ou Haiku custam bem menos (/model).',
    })
  }

  const order = { alta: 0, media: 1, baixa: 2 }

  return tips.sort((a, b) => order[a.level] - order[b.level])
}
