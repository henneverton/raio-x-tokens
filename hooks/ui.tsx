import type { RenderElement } from 'claude-code'

import type { Limit, Ranked, Scan, Snapshot, Usage, WeekReport } from '../types'
import { advise, allInput, fmt, sumTotals } from './advice'

/** A tabela de elementos da superfície ($.ui.resolve(e)). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Els = Record<'Box' | 'Text' | 'Button' | 'Progress', any>

/** Paleta: chaves de tema, que seguem o tema claro/escuro da pessoa. */
export const C = {
  brand: 'claude',
  limits: 'suggestion',
  days: 'success',
  folders: 'claude',
  chats: 'permission',
  spent: 'merged',
  tools: 'ide',
  tips: 'warning',
  why: 'subtle',
} as const

export const tone = (pct: number) => (pct >= 80 ? 'error' : pct >= 50 ? 'warning' : 'success')

const DAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
export const when = (iso?: string) => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''

  return `${DAYS[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const hhmm = (iso?: string) => {
  const d = iso ? new Date(iso) : undefined

  return d && !Number.isNaN(d.getTime())
    ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    : ''
}

/** Barra fina: ━━━━──── (cheio colorido, resto apagado). */
const fill = (part: number, whole: number, size: number) =>
  whole > 0 ? Math.min(size, Math.max(part > 0 ? 1 : 0, Math.round((part / whole) * size))) : 0

/** Mini barra de pílulas: ▰▰▰▱▱▱ */
const pills = (pct: number, size = 6) => {
  const n = fill(pct, 100, size)

  return '▰'.repeat(n) + '▱'.repeat(size - n)
}

const LIMIT_NAMES: Record<string, string> = {
  seven_day: 'Semana (7 dias)',
  five_hour: 'Sessão (5 horas)',
  seven_day_opus: 'Semana · Opus',
  seven_day_sonnet: 'Semana · Sonnet',
  spend_limit: 'Limite de gasto',
}

/** Kit de peças visuais ligado à superfície e à largura. */
export function kit(E: Els, width: number) {
  const { Box, Text } = E
  const inner = Math.max(20, width - 4) // borda + respiro do cartão
  const barW = Math.max(6, Math.min(22, inner - 28))

  const Chip = (p: { k: string; color: string; children: string | number }) => (
    <Text key={p.k} backgroundColor={p.color} color="inverseText" bold>
      {` ${p.children} `}
    </Text>
  )

  const Card = (p: { k: string; title: string; icon: string; color: string; children?: unknown; right?: RenderElement }) => (
    <Box key={p.k} flexDirection="column" borderStyle="round" borderColor={p.color} paddingX={1} marginTop={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold color={p.color}>
          {p.icon} {p.title}
        </Text>
        {p.right ?? <Text> </Text>}
      </Box>
      {p.children}
    </Box>
  )

  const Bar = (p: { k: string; label: string; value: number; whole: number; color: string; right?: string; sub?: string }) => {
    const n = fill(p.value, p.whole, barW)

    return (
      <Box key={p.k} flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text mono>
            <Text color={p.color}>{'━'.repeat(n)}</Text>
            <Text color="subtle">{'─'.repeat(barW - n)}</Text>
          </Text>
          <Text tabular bold color={p.color}>
            {(p.right ?? fmt(p.value)).padStart(6)}
          </Text>
          <Text wrap="truncate-end">{p.label}</Text>
        </Box>
        {p.sub && (
          <Text dimColor wrap="truncate-end">
            {' '.repeat(barW + 8)}
            {p.sub}
          </Text>
        )}
      </Box>
    )
  }

  const Ranks = (p: { k: string; list: Ranked[]; color: string; withCount?: boolean }) =>
    p.list.map(r => (
      <Bar
        k={`${p.k}-${r.name}`}
        label={`${r.name}${p.withCount && r.count ? `  · ${r.count} chats` : ''}`}
        value={r.weight}
        whole={p.list[0]?.weight ?? 1}
        right={`${Math.round(r.share)}%`}
        color={p.color}
        sub={r.detail ? `${fmt(r.raw)} tokens · ${r.detail}` : undefined}
      />
    ))

  const LimitRow = (p: { l: Limit }) => (
    <Box key={`lim-${p.l.kind}`} flexDirection="column" marginTop={1}>
      <E.Progress
        label={LIMIT_NAMES[p.l.kind] ?? p.l.kind}
        value={Math.min(100, p.l.percentUsed)}
        max={100}
        valueText={`${Math.round(p.l.percentUsed)}% usado`}
        color={tone(p.l.percentUsed)}
      />
      <Box flexDirection="row" gap={1}>
        <Chip k="free" color={tone(p.l.percentUsed)}>{`${Math.max(0, Math.round(100 - p.l.percentUsed))}% livre`}</Chip>
        {p.l.resetsAt && <Text dimColor>renova {when(p.l.resetsAt)}</Text>}
      </Box>
    </Box>
  )

  return { Chip, Card, Bar, Ranks, LimitRow, inner }
}

// ───────────────────────── FAIXA (ribbon) ─────────────────────────

export function band(
  E: Els,
  p: { cols: number; maxRows: number; isCollapsed: boolean },
  d: { lim: Limit[]; rep: WeekReport | null; st: Scan },
  on: { open: () => unknown; hide: () => unknown },
) {
  const { Box, Text, Button } = E
  const five = d.lim.find(l => l.kind === 'five_hour')
  const seven = d.lim.find(l => l.kind === 'seven_day')
  const rep = d.rep
  const sep = <Text color="subtle"> │ </Text>

  const parts: { k: string; w: number; el: RenderElement }[] = []
  if (seven) {
    const pct = seven.percentUsed
    parts.push({
      k: 'week',
      w: 38,
      el: (
        <Text key="week">
          <Text color={tone(pct)}>{pills(pct)}</Text>{' '}
          <Text backgroundColor={tone(pct)} color="inverseText" bold>{` ${Math.round(pct)}% `}</Text>{' '}
          <Text bold>{Math.max(0, Math.round(100 - pct))}% livre</Text>
          {seven.resetsAt ? <Text dimColor> · renova {when(seven.resetsAt)}</Text> : ''}
        </Text>
      ),
    })
  }
  if (rep) {
    const pct = seven?.percentUsed
    parts.push({
      k: 'tok',
      w: 30,
      el: (
        <Text key="tok">
          <Text bold color={C.chats}>{fmt(rep.total.raw)}</Text> tokens
          {pct !== undefined && pct >= 1 ? (
            <Text dimColor> · ≈<Text color={C.days}>{fmt((rep.total.raw * (100 - pct)) / pct)}</Text> restantes</Text>
          ) : ''}
        </Text>
      ),
    })
  }
  if (five) {
    parts.push({
      k: '5h',
      w: 20,
      el: (
        <Text key="5h">
          <Text dimColor>5h </Text>
          <Text color={tone(five.percentUsed)}>{pills(five.percentUsed, 4)}</Text> <Text bold>{Math.round(five.percentUsed)}%</Text>
          {five.resetsAt ? <Text dimColor> ⟳{hhmm(five.resetsAt)}</Text> : ''}
        </Text>
      ),
    })
  }

  const isBoxed = !p.isCollapsed && p.maxRows >= 5
  let room = p.cols - 34 - (isBoxed ? 4 : 0)
  const shown = parts.filter(x => {
    if (x.w + 3 > room) return false
    room -= x.w + 3

    return true
  })

  const line1 = (
    <Box key="l1" flexDirection="row" justifyContent="space-between">
      <Box flexDirection="row">
        <Text backgroundColor={C.brand} color="inverseText" bold>
          {' ◆ Tokens da semana '}
        </Text>
        <Text> </Text>
        {shown.length === 0 && (
          <Text dimColor>
            {d.st.isRunning && d.st.of > 0 ? `lendo históricos ${d.st.done}/${d.st.of}…` : 'aguardando dados…'}
          </Text>
        )}
        {shown.map((x, i) => (
          <Text key={`p-${x.k}`}>
            {i > 0 ? sep : ''}
            {x.el}
          </Text>
        ))}
      </Box>
      <Box flexDirection="row" gap={1}>
        <Button key="open" label="Painel" variant="primary" onPress={on.open} />
        <Button key="hide" label="Hide" variant="secondary" onPress={on.hide} />
      </Box>
    </Box>
  )

  if (p.isCollapsed || p.maxRows < 2 || !rep) return line1

  const proj = rep.folders[0]
  const chat = rep.chats[0]
  const line2 = (
    <Text key="l2" wrap="truncate-end">
      {proj ? (
        <Text>
          <Text color={C.folders}>● </Text>
          <Text dimColor>Projeto </Text>
          <Text bold>{proj.name}</Text> <Text color={C.folders} bold>{Math.round(proj.share)}%</Text>
        </Text>
      ) : ''}
      {proj && chat ? sep : ''}
      {chat ? (
        <Text>
          <Text color={C.chats}>● </Text>
          <Text dimColor>Chat </Text>
          <Text bold>“{chat.name.slice(0, 42)}”</Text> <Text color={C.chats} bold>{Math.round(chat.share)}%</Text>
        </Text>
      ) : ''}
    </Text>
  )

  if (p.maxRows < 3) return <Box flexDirection="column">{line1}{line2}</Box>

  const model = rep.models[0]
  const tool = rep.tools[0]
  const cache = rep.total.raw > 0 ? Math.round((rep.total.cacheRead / rep.total.raw) * 100) : 0
  const line3 = (
    <Text key="l3" wrap="truncate-end">
      <Text color={C.spent}>● </Text>
      <Text dimColor>Mais gastou </Text>
      {model ? <Text bold>{model.name} {Math.round(model.share)}%</Text> : ''}
      {tool ? (
        <Text>
          {sep}
          <Text color={C.tools}>● </Text>
          <Text dimColor>Ferramenta </Text>
          <Text bold>{tool.name}</Text> <Text dimColor>{fmt(tool.tokens)}</Text>
        </Text>
      ) : ''}
      {sep}
      <Text color={C.days}>● </Text>
      <Text dimColor>Cache </Text>
      <Text bold>{cache}%</Text>
    </Text>
  )

  const body = [line1, line2, line3]

  return isBoxed ? (
    <Box flexDirection="column" borderStyle="round" borderColor={C.brand} paddingX={1}>
      {body}
    </Box>
  ) : (
    <Box flexDirection="column">{body}</Box>
  )
}

// ───────────────────────── PAINEL ─────────────────────────

export function paneHeader(
  E: Els,
  current: 'semana' | 'conversa',
  isBandHidden: boolean,
  on: { semana: () => unknown; conversa: () => unknown; refresh: () => unknown; showBand: () => unknown },
) {
  const { Box, Text, Button } = E

  return (
    <Box key="hdr" flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between">
        <Text backgroundColor={C.brand} color="inverseText" bold>
          {' ◆ Raio-X de Tokens '}
        </Text>
        <Button key="refresh" label="⟳ Atualizar" variant="secondary" onPress={on.refresh} />
      </Box>
      <Box flexDirection="row" gap={1} marginTop={1}>
        <Button key="tab-semana" label="📅 Semana" variant={current === 'semana' ? 'primary' : 'secondary'} onPress={on.semana} />
        <Button
          key="tab-conversa"
          label="💬 Esta conversa"
          variant={current === 'conversa' ? 'primary' : 'secondary'}
          onPress={on.conversa}
        />
        {isBandHidden && <Button key="show-band" label="Mostrar faixa" variant="secondary" onPress={on.showBand} />}
      </Box>
    </Box>
  )
}

export function weekTab(E: Els, width: number, d: { lim: Limit[]; rep: WeekReport | null; st: Scan }) {
  const { Box, Text } = E
  const { Card, Bar, Ranks, LimitRow, Chip } = kit(E, width)
  const rep = d.rep
  const seven = d.lim.find(l => l.kind === 'seven_day')
  const pct = seven?.percentUsed
  const cards: unknown[] = []

  cards.push(
    <Card k="lim" icon="🎯" title="Limites do plano" color={seven ? tone(seven.percentUsed) : C.limits}>
      {d.lim.length === 0 && (
        <Text dimColor>Aparecem depois da próxima resposta do Claude (planos Pro/Max).</Text>
      )}
      {d.lim.map(l => (
        <LimitRow l={l} />
      ))}
      {rep && (
        <Box flexDirection="column" marginTop={1}>
          <Box flexDirection="row" gap={1}>
            <Chip k="used" color={C.chats}>{`${fmt(rep.total.raw)} usados`}</Chip>
            {pct !== undefined && pct >= 1 && (
              <Chip k="left" color={C.days}>{`≈ ${fmt((rep.total.raw * (100 - pct)) / pct)} restantes`}</Chip>
            )}
            <Text dimColor>{rep.total.requests} respostas</Text>
          </Box>
          <Text dimColor>
            A Anthropic só informa a %; os restantes são estimativa no mesmo ritmo (não inclui claude.ai nem outros
            computadores).
          </Text>
        </Box>
      )}
    </Card>,
  )

  if (!rep) {
    cards.push(
      <Card k="wait" icon="⏳" title="Lendo históricos" color={C.why}>
        <Text dimColor>
          {d.st.error
            ? `Não consegui ler os históricos: ${d.st.error}`
            : d.st.of > 0
              ? `${d.st.done}/${d.st.of} arquivos…`
              : 'Começando…'}
        </Text>
      </Card>,
    )

    return <Box flexDirection="column">{cards}</Box>
  }

  const maxDay = Math.max(...rep.days.map(x => x.raw), 1)
  cards.push(
    <Card k="days" icon="📅" title="Por dia" color={C.days}>
      {rep.days.map(x => (
        <Bar k={`d-${x.name}`} label={x.name} value={x.raw} whole={maxDay} color={C.days} />
      ))}
    </Card>,
  )
  cards.push(
    <Card k="folders" icon="🗂" title="Projetos que mais gastam" color={C.folders}>
      {Ranks({ k: 'f', list: rep.folders, color: C.folders, withCount: true })}
    </Card>,
  )
  cards.push(
    <Card k="chats" icon="💬" title="Chats que mais gastam" color={C.chats}>
      {Ranks({ k: 'c', list: rep.chats, color: C.chats })}
    </Card>,
  )

  const t = rep.total
  cards.push(
    <Card k="spent" icon="🔥" title="O que mais gastou" color={C.spent}>
      <Text bold dimColor>Modelos</Text>
      {Ranks({ k: 'm', list: rep.models, color: C.spent })}
      <Box marginTop={1}>
        <Text bold dimColor>Tipo de token</Text>
      </Box>
      <Bar k="k-cr" label="lido do cache · 0,1×" value={t.cacheRead} whole={t.raw} color="success" />
      <Bar k="k-cw" label="gravado no cache · 1,25–2×" value={t.cacheWrite} whole={t.raw} color="warning" />
      <Bar k="k-in" label="entrada sem cache · 1×" value={t.input} whole={t.raw} color="suggestion" />
      <Bar k="k-out" label="saída + raciocínio · 5×" value={t.output} whole={t.raw} color="error" />
      {rep.agents.requests > 0 && (
        <Text dimColor>
          Subagentes: {fmt(rep.agents.raw)} tokens ·{' '}
          {t.weight > 0 ? Math.round((rep.agents.weight / t.weight) * 100) : 0}% do gasto
        </Text>
      )}
      {rep.tools.length > 0 && (
        <Box marginTop={1}>
          <Text bold dimColor>Ferramentas · texto que trouxeram ao contexto</Text>
        </Box>
      )}
      {rep.tools.map(x => (
        <Bar k={`t-${x.name}`} label={x.name} value={x.tokens} whole={rep.tools[0]?.tokens ?? 1} color={C.tools} />
      ))}
    </Card>,
  )
  cards.push(
    <Box key="foot" marginTop={1}>
      <Text dimColor>
        % = parte do gasto da semana, pesando cada tipo de token pelo preço.{d.st.isRunning ? ' ⟳ atualizando…' : ''}
      </Text>
    </Box>,
  )

  return <Box flexDirection="column">{cards}</Box>
}

export function chatTab(E: Els, width: number, d: { snap: Snapshot | null; u: Usage }) {
  const { Box, Text } = E
  const { Card, Bar, Chip } = kit(E, width)
  const { snap, u } = d
  const total = sumTotals(u.main, u.agents)
  const all = allInput(total) + total.output
  const catWhole = (snap?.categories ?? []).reduce((n, c) => n + c.tokens, 0)
  const m = snap?.messages
  const tools = (snap?.tools ?? []).slice(0, 6)
  const toolWhole = Math.max(1, ...tools.map(x => x.resultTokens + x.callTokens))
  const tips = advise(snap, u)
  const cards: unknown[] = []

  cards.push(
    <Card k="ctx" icon="🧠" title="Contexto desta conversa" color={snap?.percent !== undefined ? tone(snap.percent) : C.limits}>
      {!snap && <Text dimColor>Aguardando a primeira resposta do modelo…</Text>}
      {snap?.percent !== undefined && (
        <E.Progress
          label="Janela de contexto"
          value={Math.min(100, snap.percent)}
          max={100}
          valueText={`${snap.percent}% · ${fmt(snap.tokens)} de ${fmt(snap.window)}`}
          color={tone(snap.percent)}
        />
      )}
      {snap && (
        <Box flexDirection="row" gap={1} marginTop={1}>
          {snap.usd !== undefined && <Chip k="usd" color={C.spent}>{`US$ ${snap.usd.toFixed(2)}`}</Chip>}
          <Chip k="req" color={C.chats}>{`${total.requests} requisições`}</Chip>
          {snap.isCacheWarm !== undefined && (
            <Chip k="cache" color={snap.isCacheWarm ? 'success' : 'inactive'}>
              {snap.isCacheWarm ? '● cache ativo' : '○ cache frio'}
            </Chip>
          )}
        </Box>
      )}
    </Card>,
  )

  if (snap && snap.categories.length > 0) {
    cards.push(
      <Card k="cat" icon="📦" title="O que ocupa o contexto" color={C.folders}>
        {snap.categories.map(c => (
          <Bar k={`c-${c.name}`} label={c.name} value={c.tokens} whole={catWhole} color={C.folders} />
        ))}
        {m && (
          <Box marginTop={1}>
            <Text bold dimColor>Dentro das mensagens</Text>
          </Box>
        )}
        {m && <Bar k="m-tr" label="resultados de ferramentas" value={m.toolResults} whole={catWhole} color={C.tools} />}
        {m && <Bar k="m-tc" label="chamadas de ferramentas" value={m.toolCalls} whole={catWhole} color={C.tools} />}
        {m && <Bar k="m-as" label="respostas do Claude" value={m.assistant} whole={catWhole} color={C.chats} />}
        {m && <Bar k="m-us" label="suas mensagens" value={m.user} whole={catWhole} color={C.days} />}
        {m && <Bar k="m-at" label="anexos e lembretes" value={m.attachments} whole={catWhole} color={C.spent} />}
      </Card>,
    )
  }

  if (tools.length > 0) {
    cards.push(
      <Card k="tools" icon="🔧" title="Ferramentas que mais pesam" color={C.tools}>
        {tools.map(x => (
          <Bar k={`t-${x.name}`} label={x.name} value={x.resultTokens + x.callTokens} whole={toolWhole} color={C.tools} />
        ))}
      </Card>,
    )
  }

  cards.push(
    <Card k="acc" icon="🔥" title="Gasto acumulado nesta conversa" color={C.spent}>
      <Bar k="u-cr" label="lido do cache · 0,1×" value={total.cacheRead} whole={all} color="success" />
      <Bar k="u-cw" label="gravado no cache · 1,25×" value={total.cacheWrite} whole={all} color="warning" />
      <Bar k="u-in" label="entrada sem cache · 1×" value={total.input} whole={all} color="suggestion" />
      <Bar k="u-out" label="saída + raciocínio · 5×" value={total.output} whole={all} color="error" />
      {u.agents.requests > 0 && (
        <Text dimColor>
          Subagentes: {u.agents.requests} req · {fmt(allInput(u.agents) + u.agents.output)} tokens
        </Text>
      )}
      {u.byModel.map(x => (
        <Text key={`mod-${x.model}`} dimColor>
          {x.model}: {x.totals.requests} req · {fmt(allInput(x.totals) + x.totals.output)} tokens
        </Text>
      ))}
    </Card>,
  )

  cards.push(
    <Card k="tips" icon="💡" title="Sugestões para reduzir" color={C.tips}>
      {tips.length === 0 && <Text color="success">✓ Nada preocupante por enquanto.</Text>}
      {tips.map((x, i) => (
        <Box key={`tip-${i}`} flexDirection="row" gap={1} marginTop={i > 0 ? 1 : 0}>
          <Text backgroundColor={x.level === 'alta' ? 'error' : x.level === 'media' ? 'warning' : 'suggestion'} color="inverseText" bold>
            {x.level === 'alta' ? ' ALTA ' : x.level === 'media' ? ' MÉDIA ' : ' BAIXA '}
          </Text>
          <Text>{x.text}</Text>
        </Box>
      ))}
    </Card>,
  )

  cards.push(
    <Card k="why" icon="❓" title="Por que consome tanto" color={C.why}>
      <Text dimColor>
        O modelo não tem memória entre mensagens: a cada pergunta e a cada uso de ferramenta, o contexto inteiro
        (sistema + ferramentas + histórico) é reenviado. Conversas longas, arquivos grandes e muitos MCPs
        multiplicam o gasto. O cache barateia a repetição, mas expira após pausas.
      </Text>
    </Card>,
  )

  return <Box flexDirection="column">{cards}</Box>
}
