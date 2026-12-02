# Raio-X de Tokens

Mod para o Claude Code com duas partes. Uma faixa fixa acima da caixa de mensagem mostra o contexto da conversa, os limites do plano (semana e 5 horas, com % livre e hora de renovação), um mini gráfico dos tokens dos últimos prompts, o estado do cache, o custo estimado e a dica mais importante do momento. O botão "Raio-X" abre o painel completo: na aba Semana, os tokens usados e a estimativa do que resta, o gasto por dia, as pastas e chats que mais gastam, e o que mais gastou (modelos, tipos de token, subagentes, ferramentas); na aba Esta conversa, o que ocupa o contexto, por que consome e sugestões para reduzir. Use `/tokens` para abrir ou atualizar. Valores são estimativas, não a fatura.

## O que mostra

- **Faixa acima do prompt** (botões *Painel* e *Hide*): % usada e livre da semana, data de renovação, tokens da semana e estimativa do que resta, janela de 5 horas, projeto e chat que mais gastam, modelo, ferramenta e cache.
- **Painel** com duas abas:
  - **Semana**: limites do plano, gasto por dia, projetos e chats que mais gastam, modelos, tipos de token, subagentes e ferramentas.
  - **Esta conversa**: o que ocupa o contexto, ferramentas que mais pesam, gasto acumulado, sugestões para reduzir e por que consome tanto.

Tudo é calculado no seu computador a partir dos históricos em `~/.claude/projects`; nada é enviado para fora. O mod guarda um cache em `~/.claude/raio-x-tokens/cache.json` para só reler o que mudou.

## Instalação

No terminal, no prompt do Claude Code:

```
/plugin install raio-x-tokens --marketplace henneverton/raio-x-tokens
```

Responda `y` para adicionar o marketplace e escolha o escopo (Enter para o de usuário).

Ou, de um shell:

```
claude plugin install raio-x-tokens --marketplace henneverton/raio-x-tokens
```

No app desktop, onde `/plugin` não roda: clique em **+** ao lado da caixa de mensagem → **Plugins** → **Add marketplace** com `henneverton/raio-x-tokens` → **Add plugin**.

Depois de instalado, `/tokens` abre o painel e traz a faixa de volta se ela estiver escondida.
