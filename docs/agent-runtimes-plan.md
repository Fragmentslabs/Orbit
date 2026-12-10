# Plano: runtimes de agente externos (assinaturas) no Orbit

Status: fases 0 e 1 feitas no branch `claude/agent-runtimes` (2026-11-26). Escrito a partir de uma
leitura do Orbit (`homolog`, `bc16af58`) e do openbot (`main`, `78ad15d10`).

### Estado (2026-11-27)

Feito no branch `claude/agent-runtimes`, em `apps/desktop/electron/lib/agent-runtimes/`:

- Núcleo (fase 1): tipos, registro, sessões, ponte MCP, adaptador `LanguageModelV4`.
- Driver do **Claude Code** (`drivers/claude-code/`): `stream-json` com o `claude` do usuário,
  pedidos de permissão por `control_request`, interrupção, retomada, `claude auth login`.
- Driver do **OpenCode** (`drivers/opencode/`) sobre um cliente **ACP** genérico (`drivers/acp/`).
- Aba Provedores: linhas de assinatura na lista normal e os filtros Todos, Provedores,
  Assinaturas e Local (`src/components/runtime-row.tsx`, `provider-filter.tsx`), textos em en e pt-BR.
- Testes: 53 em 9 arquivos, com CLIs de mentira (`testing/fake-claude.mjs`, `fake-acp-agent.mjs`).

Verificado ao vivo:

- **OpenCode 2.0.28, de ponta a ponta** (`ORBIT_LIVE_RUNTIME=opencode`): lista de modelos
  gratuitos, um turno, uma ferramenta do Orbit chamada pela ponte (com nome e resultado reais no
  stream) e a segunda mensagem na mesma sessão nativa.
- **Claude Code 2.1.317, só o começo**: o handshake `initialize`, a falha de uma retomada
  inexistente e a resposta de um CLI sem login (`authentication_failed`). Um turno de verdade
  **não foi rodado**: o `claude` desta máquina não tem login.

Atualização (2026-11-27, depois do teste do usuário):

- **Ferramentas sob demanda**: a ponte lista só o conjunto ativo do turno mais `tools_load` e
  `tools_list`. Depois de `tools_load` ela envia `notifications/tools/list_changed` por um fluxo
  SSE (`GET` da ponte) e a CLI recarrega a lista. Verificado ao vivo nas duas CLIs
  (`ORBIT_LIVE_ONDEMAND=claude-code|opencode`, `testing/live-ondemand.test.ts`).
- **Sem ferramentas nativas duplicadas**: Claude Code roda com `--tools Task,WebSearch,WebFetch,ToolSearch`;
  OpenCode nega bash, edit, read, glob, grep, list, patch, todo, skill, question e lsp por
  `OPENCODE_CONFIG_CONTENT`. Ficam só as que o Orbit não tem (web, subagentes).
- **Laço do Orbit**: os lembretes de todo, overclaim e tela já rodam, porque ficam no laço externo do
  engine. Novos: nível de raciocínio repassado como `--effort`, teto de passos (a CLI é interrompida e o
  turno termina como `length`). A compactação automática do Orbit é pulada para CLIs: a CLI compacta
  a própria sessão e o cache de prompt também é dela.
- **Subagentes do Claude Code**: as chamadas de ferramenta deles aparecem no chat; o texto não.
- **Imagens**: uma sessão nativa nova recebe as 4 imagens mais recentes das mensagens anteriores.

Codex, Gemini e Grok (2026-11-27):

- Os três entram como drivers ACP por uma fábrica (`drivers/acp/driver.ts`): cada um é só um
  descritor (comando, leitura de login, método de `authenticate`, ferramentas nativas desligadas).
  Gemini: `gemini --acp`. Grok: `grok agent stdio`. Codex: `codex-acp` (adaptador open source da Zed,
  Apache-2.0, que embute o Codex); o Codex não fala ACP sozinho.
- Verificado ao vivo, sem login: detecção, versão (o `codex-acp` não tem `--version`; lê o
  `package.json` do pacote), estado "sem login" de cada um, e `initialize`/`session/new` de cada um
  (`ORBIT_LIVE_BIN=... testing/live-status.test.ts`). O Grok informa seus modelos já no `initialize`.
- **Não verificado**: um turno de verdade de cada um, o login pelo `authenticate`, a lista de modelos
  depois do login (Gemini e Codex), e se o corte das ferramentas nativas do Gemini e do Grok funciona.
  Isso exige a conta de quem testa.
- O Codex mantém as ferramentas nativas de shell e patch: o adaptador não tem como desligá-las.

Tela de Provedores nova (2026-11-28), em `apps/desktop/src/components/providers/`:

- Abre em "o que está conectado" (lista compacta, clicável) e, embaixo, três caminhos para adicionar:
  assinatura, chave de API e local. Sem nada conectado, abre na primeira execução, só com os três caminhos.
- Cada caminho tem a sua tela (`add-screens.tsx`): assinaturas (uma linha por CLI com a ação do estado),
  API (mais usados + busca entre todos) e local (detectar ou adicionar à mão).
- Clicar em um item conectado abre o detalhe (`provider-detail.tsx`): modelos com imagens, raciocínio,
  ferramentas, níveis e contexto; para um plano, o uso das janelas de 5 horas e da semana.
- O logo de uma assinatura é o da empresa por trás dela (Anthropic, OpenAI, Google, xAI).
- Os filtros por badge saíram; o selo Plano, API ou Local de cada linha diz o tipo.

Gemini pelo Antigravity (2026-11-28):

- O Gemini CLI oficial não aceita mais conta Google pessoal ("this client is no longer supported ...
  migrate to Antigravity"), então o driver `gemini` agora roda o **Antigravity CLI** (`antigravity acp`),
  como o OpenBot faz. A licença do Google não permite embutir o programa: a pessoa baixa de
  `github.com/google-antigravity/antigravity-cli/releases`.
- O comando do editor Antigravity tem o mesmo nome. O CLI é o que imprime só um número em `--version`
  (o editor imprime três linhas): é assim que o Orbit os distingue.
- Verificado ao vivo com o 1.5.19: detecção, `initialize`, e "Authentication required" sem login.
  **Não verificado**: o login (`antigravity acp --login`), os modelos, um turno e se o CLI pede
  `authenticate` a cada sessão mesmo logado.
- As ferramentas nativas do Antigravity continuam ligadas (há uma configuração `disabledTools`, mas
  não achei onde ela vale no modo ACP).

Codex nativo (2026-11-28): o `codex-acp` foi trocado pelo driver nativo sobre `codex app-server`.

- Motivo: o `codex-acp` 0.16.0 (a última versão) não consegue ler a lista de modelos do backend de hoje
  ("unknown variant `max`") e oferece só modelos que uma conta ChatGPT não tem ("The 'gpt-5.5' model is
  not supported ... with a ChatGPT account"), que ele mostrava como "Internal error". O Codex de verdade
  (0.172.0) lista os modelos da conta: `model/list`.
- O driver (`drivers/codex/`) fala o protocolo do `codex app-server` (uma linha JSON por mensagem): thread,
  turno, interrupção, aprovações de comando e de arquivo pelo fluxo de permissão do Orbit, as ferramentas
  do Orbit como servidor MCP da configuração do thread, limites do plano e janela de contexto.
- Pede o programa `codex` (`npm install -g @openai/codex`). Login: `codex login`; estado: `codex login status`.
- Verificado ao vivo (Codex 0.172.0, plano free): lista de modelos, um turno, uma ferramenta do Orbit pela
  ponte e a segunda mensagem na mesma sessão. Não verificado: aprovação de comando nativo, edição de
  arquivo e imagem num turno real.
- Qualquer agente ACP que responda só "Internal error" agora mostra o motivo que ele escreve no stderr.

Muse Code, da Meta (2026-12-10): driver ACP em `drivers/muse/` sobre `muse acp`.

- Verificado ao vivo com o 1.4.28, sem login: detecção (`~/.local/bin/muse`), `--version`, `initialize` (método
  `muse-login`, MCP por HTTP aceito), `session/new` sem login ("log in to Muse before opening a session"), estado
  "sem login" por `muse usage` (sai com 1) e a saída de `muse login` (página `auth.meta.com` e código).
- As ferramentas nativas de shell e escrita são desligadas por `--disable-shell --disable-write`; a leitura de
  arquivos não tem flag e fica ligada. Aprovação é por sessão, escolhida pelo cliente ACP.
- **Não verificado** (precisa de login): um turno, a lista de modelos, se o `muse acp` recebe a ponte MCP do
  Orbit em `session/new`, e o formato de `muse usage --json` (por isso não há leitura de limites do plano).
- O nível "contributor" do modelo pode usar os dados para melhorar produtos da Meta.

O que o smoke ao vivo mostrou, e já está no código:

- O OpenCode lê a lista de ferramentas MCP **ao abrir a sessão**, antes do turno. A ponte agora
  recebe as ferramentas do turno antes de abrir a sessão.
- O OpenCode 2 chama ferramentas MCP por um `execute` em JavaScript ("code mode"). A chamada não
  aparece com o nome da ferramenta no ACP. Por isso a **ponte** emite os eventos das ferramentas do
  Orbit (nome, entrada e resultado reais), e o que o CLI diz delas é descartado.
- Dois instalados (Homebrew 1.19.0 e npm 2.0.28): o resolvedor busca no PATH primeiro, pula o que
  é mais velho que o mínimo e usa o PATH do shell. `opencode v2.0.28` não casava `\b`.

Não feito, ou não verificado:

- Um turno real do Claude Code (login, permissões, interrupção, retomada com o CLI de verdade).
- `claude auth login` pelo botão Entrar.
- O `runChat` inteiro com um runtime (painel, `ToolPart`, eventos); só o `streamText` foi testado.
- O registro das edições nativas no journal de revert (`onFileWrite`): ligado, mas o journal só
  ouve escritas dentro do escopo do turno, e isso não foi confirmado.
- A compactação automática ainda roda para um modelo de runtime; esforço e modelo do OpenCode.
- A tela foi vista só numa página com IPC simulado, não no app Electron.
- Windows e Linux: caminhos de instalação e `detached`/`killTree` não foram testados.

## 1. Objetivo

Permitir que um chat do Orbit rode sobre um **CLI de agente oficial** (Claude Code, OpenCode e,
depois, Gemini CLI, Codex e qualquer agente ACP) com a assinatura ou o login do próprio usuário, em
vez de uma chave de API. O Orbit continua dono da conversa, da UI, do painel lateral, do companion
mobile e das suas ferramentas. O CLI é dono do loop do modelo.

Requisitos:

- **Genérico.** Um núcleo único e drivers pequenos. Um novo CLI é um driver novo, sem mexer no
  `chat-engine.ts`.
- **Mesmas opções do openbot** (ver a tabela da seção 9), entregues por fases.
- **Prioridade de testes:** Claude Code e OpenCode.
- **Código próprio.** Nenhum código, comentário ou texto copiado do openbot (seção 10).

## 2. Como o Orbit funciona hoje (o que importa para o plano)

| Parte | Onde | Observação |
| --- | --- | --- |
| Resolução de modelo | `electron/lib/providers.ts` (`resolveModel`) | Devolve um `LanguageModel` do AI SDK (`ai@7.0.52`, spec `LanguageModelV4`). |
| Turno do chat | `electron/lib/chat-engine.ts` (`runChat`, ~linha 2448) | `streamText` com `tools`, `activeTools`, `toolApproval`, `prepareStep`. Consome `result.fullStream` e trata cada `tool-result` por nome de ferramenta (players de áudio, imagens, peças, painel). |
| Eventos para UI | `emit()` em `chat-engine.ts` → `chat:event` (`ChatEvent` em `packages/shared/src/chat.ts`) | Já é repassado ao overlay e ao companion. |
| Ferramentas | `electron/lib/tools/index.ts` (`buildToolSet`) | `ToolSet` do AI SDK (zod + `execute`). Famílias sob demanda em `tools/catalog.ts` e ponte `tools/load.ts`. |
| Aprovação | `electron/lib/permission/index.ts` (`createToolApproval`) | Política, hooks do usuário, confiança por turno e por sessão, card de permissão. |
| Prompt | `electron/lib/prompts.ts` (`buildSystemPrompt`) + bloco do turno (perfil, memórias, skills, guias) | |
| Outras chamadas de modelo | título, sugestão, revisão do loop, compactação, subagentes, orquestrador, pipeline | Todas passam por `resolveModel` / `resolveAuxModel`. |
| Revert | `electron/lib/session/write-journal.ts` (`recordToolWrite`) + snapshot de árvore | Só as ferramentas do Orbit registram escrita. |
| MCP | `electron/lib/mcp/` | Orbit é só **cliente** MCP hoje (`@modelcontextprotocol/sdk@^1.29`). |

## 3. Decisão central: o CLI entra como um `LanguageModel`

Duas formas foram avaliadas:

1. **Um caminho novo dentro do `runChat`** para "turno de CLI". Duplica o consumo do stream e o
   pós-processamento por ferramenta. Rejeitado.
2. **Um adaptador `LanguageModelV4`** que fala com o CLI. **Escolhido.**

Como o adaptador funciona:

- `resolveModel('cli:claude-code', 'sonnet')` devolve um `RuntimeLanguageModel`.
- Uma chamada `doStream` = **um turno inteiro do CLI** (com todos os passos internos dele).
- Cada chamada de ferramenta do CLI sai no stream como `tool-call` + `tool-result` com
  `providerExecuted: true` (e `dynamic: true`). O AI SDK não executa nada e só repassa. O laço
  `for await (const part of result.fullStream)` do `chat-engine.ts` recebe as mesmas partes de
  hoje, então **todo o pós-processamento por nome de ferramenta continua funcionando**.
- O adaptador ignora `tools`, `activeTools`, `toolChoice` e `prepareStep`: o CLI recebe as
  ferramentas pelo MCP (seção 5).
- O adaptador recebe o histórico inteiro, mas envia ao CLI **só o que é novo** desde o último turno
  daquela sessão (o vínculo da seção 4.3). Os "nudges" de auto-continue do `runChat` viram uma nova
  mensagem de usuário na sessão do CLI.
- `system` vira as instruções do Orbit para o CLI (seção 6).
- Uso de tokens vem do CLI. Custo = 0 com a marca "assinatura".

Vantagem: título, sugestão, compactação, subagentes, orquestrador e pipeline passam a funcionar com
assinatura sem mudança nos chamadores. Uma chamada sem ferramentas (título etc.) usa o modo
"one-shot" do driver.

Pontos a confirmar na fase 0: se `streamText` do `ai@7` aceita `tool-result` executado pelo provider
para ferramentas que não estão no `ToolSet`, e se `toolApproval` não é chamado para elas.

## 4. Arquitetura

### 4.1 Pastas

```
apps/desktop/electron/lib/agent-runtimes/
  index.ts                  API pública: listRuntimes, getRuntime, runtimeStatus, isRuntimeProvider
  types.ts                  AgentRuntimeDriver, AgentSession, RuntimeEvent, AuthState, RuntimeModel
  registry.ts               registro dos drivers e do catálogo (providers "cli:*")
  cli/
    resolve.ts              acha o binário (PATH do shell-env.ts, caminho configurado), lê a versão
    spawn.ts                spawn com process-manager.ts, env por allowlist, kill da árvore
    install.ts              (fase 6) download gerenciado com checagem de integridade
  auth/
    flows.ts                tipos de login: cli-command, browser-loopback, device-code, paste-code, api-key, none
    status.ts               leitura e cache do estado de login, observa arquivos de credencial
  session/
    binding-store.ts        sessão do Orbit ↔ sessão nativa do CLI (persistido)
    fingerprint.ts          hash de instruções + ferramentas + cwd + modelo
    handoff.ts              resumo do histórico do Orbit para uma sessão nova (usa continuationBrief)
  model/
    runtime-language-model.ts   o adaptador LanguageModelV4
    stream-parts.ts             RuntimeEvent → stream parts do AI SDK
  tools/
    mcp-bridge.ts           servidor MCP local que expõe um ToolSet do Orbit
    exposure.ts             quais ferramentas do Orbit vão para qual runtime
    tool-names.ts           nomes nativos ↔ nomes do Orbit, remoção de prefixo MCP
  permissions/
    bridge.ts               pedido de permissão do CLI → createToolApproval / card do Orbit
  prompt/
    runtime-prompt.ts       prompt do Orbit para um CLI (seções que o CLI já cobre ficam fora)
  journal/
    native-writes.ts        registra no write-journal as escritas das ferramentas nativas do CLI
  drivers/
    claude-code/            index, launch, events, permissions, models, auth
    acp/                    cliente ACP genérico: client, events, permissions, index
    acp/flavors/            opencode.ts, gemini.ts, custom.ts (ajustes por agente)
    codex/                  (fase 6) app-server ou adaptador ACP
  testing/
    fake-driver.ts          driver em memória para testes do núcleo
    fake-acp-agent.ts       agente ACP falso (lado agente do SDK ACP)
    fake-claude-cli.ts      processo falso que fala stream-json

packages/shared/src/agent-runtimes.ts   tipos para renderer e companion: ids, AuthState, status, modelos
apps/desktop/src/components/settings/   aba "Assinaturas" (ou seção na aba Providers)
```

Regra de dependência: `drivers/*` só importa de `types.ts` e dos módulos do núcleo. O núcleo nunca
importa um driver. Só `registry.ts` conhece a lista de drivers. `chat-engine.ts` só muda em pontos
pequenos (seção 7).

### 4.2 Contrato do driver

```ts
interface AgentRuntimeDriver {
  id: RuntimeId                       // 'claude-code' | 'opencode' | 'gemini' | 'codex' | `acp:${string}`
  label: string
  detect(): Promise<CliInfo | null>   // caminho + versão; null = não instalado
  minVersion?: string
  auth: {
    status(cli: CliInfo): Promise<AuthState>
    signIn?: SignInFlow               // um dos tipos de auth/flows.ts
    signOut?(cli: CliInfo): Promise<void>
    credentialFiles?(): string[]      // para revalidar quando mudam
  }
  listModels(cli: CliInfo, auth: AuthState): Promise<RuntimeModel[]>
  capabilities: RuntimeCapabilities   // resume, steer, partialToolInput, effort, images,
                                      // systemPrompt: 'replace' | 'append' | 'per-turn',
                                      // mcpTransport: 'http' | 'stdio', oneShot
  nativeTools: NativeToolPolicy       // quais ferramentas nativas manter, desligar ou mapear
  open(options: SessionOpenOptions): Promise<AgentSession>
}

interface AgentSession {
  readonly nativeSessionId: string
  prompt(turn: TurnInput, signal: AbortSignal): AsyncIterable<RuntimeEvent>
  steer?(text: string): Promise<void>
  setModel?(modelId: string, effort?: string): Promise<void>
  close(): Promise<void>
}

type RuntimeEvent =
  | { type: 'text-delta' | 'reasoning-delta'; id: string; delta: string }
  | { type: 'tool-start'; callId: string; name: string; origin: 'native' | 'orbit' }
  | { type: 'tool-input-delta'; callId: string; delta: string }
  | { type: 'tool-call'; callId: string; name: string; input: unknown; origin: 'native' | 'orbit' }
  | { type: 'tool-result'; callId: string; output: unknown; isError?: boolean }
  | { type: 'file-write'; path: string; callId: string }
  | { type: 'usage'; input: number; output: number; cacheRead?: number; cacheWrite?: number }
  | { type: 'rate-limit'; window: string; usedPercent?: number; resetsAt?: number }
  | { type: 'finish'; reason: 'stop' | 'length' | 'aborted' | 'error' }
  | { type: 'error'; kind: RuntimeErrorKind; message: string }
```

`RuntimeErrorKind` cobre: `not-installed`, `version-too-old`, `signed-out`, `usage-limit`,
`model-unavailable`, `stalled`, `crashed`, `refused`. Ele mapeia para `MessageErrorKind`, para a UI
explicar a causa e oferecer a ação certa (entrar, trocar de modelo, atualizar o CLI).

### 4.3 Vínculo de sessão

- Guardado junto da sessão do Orbit (`StorageKeys.session(...)`):
  `runtime: { runtimeId, nativeSessionId, fingerprint, cwd, modelId, lastSentMessageId }`.
- Ao reiniciar o app: retoma a sessão nativa (Claude `resume`, ACP `session/load` quando o agente
  suporta).
- O fingerprint mudou (instruções, ferramentas, cwd): retoma com a configuração nova quando o driver
  permite. Se não permite, abre sessão nova com o handoff do histórico.
- Troca de provider no meio do chat (API ↔ CLI ou CLI ↔ CLI): sessão nova + handoff. O histórico do
  Orbit continua a fonte da verdade e a UI não muda.
- Processos ociosos fecham depois de N minutos. O vínculo continua e o próximo turno retoma.

## 5. Ferramentas do Orbit dentro do CLI (ponte MCP)

- `tools/mcp-bridge.ts` sobe **um** servidor MCP Streamable HTTP em `127.0.0.1`, porta aleatória,
  usando `@modelcontextprotocol/sdk` (servidor). Cada sessão de runtime tem uma rota
  `/mcp/<session-key>` e um bearer próprio (HMAC da rota com um segredo do processo).
- Recusa: `Host` diferente de loopback, rota desconhecida, bearer errado. O bearer nunca vai para o
  companion e entra na lista de redação de logs.
- A ponte converte o `ToolSet` do `buildToolSet(input, ctx, ...)` daquele turno para MCP: o schema
  zod vira JSON Schema; o `execute` roda com o mesmo `ToolContext` (sessionId, diretório, abort,
  visão). Imagens voltam como conteúdo de imagem MCP.
- **Aprovação na ponte:** antes de `execute`, a ponte chama a mesma função de `createToolApproval`.
  Negado = erro de ferramenta com o motivo.
- **Famílias sob demanda:** a ponte expõe o núcleo (`CORE`) e as ferramentas-ponte de
  `tools/load.ts`. Isso mantém o contexto do CLI pequeno. Se o CLI suportar
  `notifications/tools/list_changed` (confirmar na fase 0), a família carregada pode aparecer como
  ferramenta direta.
- **Nomes:** Claude mostra `mcp__orbit__<tool>`. `tool-names.ts` tira o prefixo antes do evento
  chegar ao `chat-engine.ts`, então `audio_generate`, `motion_*`, `panel_*` etc. disparam o mesmo
  tratamento de hoje (painel lateral, player, cards de peça no celular).
- **MCPs do usuário:** dois modos por runtime. "Pelo Orbit" (padrão): os servidores do usuário
  entram como ferramentas do Orbit via ponte, com a política e o OAuth do Orbit. "Do CLI": o CLI usa
  os MCPs da própria configuração. Para Claude, o padrão desliga os MCPs da configuração do usuário
  (`strictMcpConfig`) para o agente ter o mesmo conjunto em qualquer máquina.

### Ferramentas nativas do CLI (`NativeToolPolicy`)

| Grupo | Política padrão | Motivo |
| --- | --- | --- |
| Shell, ler/editar/escrever arquivos, glob/grep | **Manter nativas** | O modelo é treinado nelas e funciona melhor. As escritas vão para o journal (seção 7). |
| Pergunta ao usuário (`AskUserQuestion`) | Desligar → `question` do Orbit | Card do Orbit, com companion. |
| Todo (`TodoWrite`) | Desligar → `todo` do Orbit | UI do Orbit. |
| Subagentes (`Task`) | Manter, ou trocar por subchats do Orbit (opção) | Os subagentes nativos não aparecem na UI do Orbit. |
| Web search/fetch | Manter nativas quando o CLI tem | O openbot fez a mesma escolha para o Codex depois de medir. |
| Agendamento, cron, remote, ferramentas de "host" do CLI | Desligar | Orbit tem rotinas próprias. |

Cada driver mapeia os nomes nativos para nomes de UI do Orbit (`Bash` → `bash`, `Edit` → `edit`
etc.), para o `ToolPart` ter o mesmo visual.

## 6. Instruções (system prompt)

- `prompt/runtime-prompt.ts` monta o prompt a partir de `buildSystemPrompt` e do bloco do turno, com
  seções marcadas. Seções que o CLI já cobre (regras gerais de código, de shell, de git) ficam fora.
  Ficam: identidade e idioma, perfil do agente, memórias, skills, mapa das famílias, regras de
  painel e de peças, preferência pelas ferramentas do Orbit para UI, computer use e navegador.
- Por driver, via `capabilities.systemPrompt`:
  - Claude Code: `append` ao preset `claude_code`. Para one-shot: `replace` e nenhuma ferramenta.
  - ACP (OpenCode, Gemini): o protocolo não tem campo de system prompt → `per-turn`: as instruções
    vão no primeiro prompt da sessão e de novo quando o fingerprint muda, ou a cada N turnos se o
    agente não informa o tamanho do contexto. OpenCode também aceita um agente próprio pela config;
    avaliar na fase 3.
- Memórias e blocos que mudam a cada turno vão na mensagem do turno, não nas instruções, para não
  invalidar o cache do prompt.
- Medir o tamanho do prompt e das ferramentas por runtime e falhar o teste quando crescer além de um
  limite (seção 8).

## 7. Integração com o resto do Orbit

| Ponto | Mudança |
| --- | --- |
| `providers.ts` | `resolveModel`: se `providerId` começa com `cli:`, devolve `RuntimeLanguageModel`. |
| `catalog.ts` / `CatalogProvider` | Campo `kind: 'api' \| 'agent-runtime'`. Os runtimes entram no catálogo com os modelos de `listModels`. |
| `chat-engine.ts` | Passa ao modelo um contexto do turno (sessionId, ToolSet, approval, ToolContext) via `AsyncLocalStorage`, como `provider-session.ts` já faz. Pula `prepareStep`, compactação automática e auto-continue por limite de passos quando `kind === 'agent-runtime'`. |
| Compactação | O CLI cuida do próprio contexto. O Orbit não compacta o histórico enviado ao CLI. A compactação do Orbit continua só para o handoff. |
| Revert | O snapshot de árvore do início do turno continua igual. `journal/native-writes.ts` registra cada escrita nativa (Claude: hook `PostToolUse` com o caminho; ACP: `locations`/diff do `tool_call`). |
| Aprovações nativas | Claude `canUseTool` e ACP `session/request_permission` → `permissions/bridge.ts` → mesma avaliação (`assess`, regras, hooks, confiança) e mesmo card `permission`. Modos `ask`/`approve`/`full` mapeados. |
| Subagentes e orquestra | Continuam ferramentas do Orbit via ponte. Cada worker usa o `workerModel`, que pode ser API ou outro runtime. |
| Chamadas auxiliares | `resolveAuxModel` prefere um modelo de API barato se houver chave. Senão usa o one-shot do runtime (uma sessão de pool reaproveitada, sem ferramentas). |
| Companion e peers | Nada novo: os eventos já saem por `emit`. O login de CLI só acontece no desktop. |
| Abort | `abortChat` → `signal` do `doStream` → interrupção do CLI (Claude `interrupt`, ACP `session/cancel`) e kill da árvore se não parar. |

## 8. Testes

Prioridade: **Claude Code e OpenCode**.

1. **Núcleo, com `fake-driver.ts`** (vitest): normalização de `RuntimeEvent` para stream parts;
   `runChat` real com o modelo falso, conferindo `ToolPart`, painel e eventos `chat:event`; vínculo,
   fingerprint e handoff; mapa de nomes.
2. **Ponte MCP**: cliente MCP real contra a ponte. Bearer errado, Host errado, rota de outra sessão,
   aprovação negada, imagem no resultado, abort no meio.
3. **Drivers com CLIs falsos**: `fake-claude-cli.ts` (stream-json) e `fake-acp-agent.ts` (lado
   agente do SDK ACP). Testam início, retomada, permissão, erro de login, limite de uso, travamento,
   crash.
4. **Smoke ao vivo**, atrás de variável de ambiente (`ORBIT_LIVE_RUNTIME=claude-code|opencode`):
   - OpenCode: usar um modelo gratuito do OpenCode (não pede chave), então dá para rodar sempre.
   - Claude Code: precisa de login. Rodar manualmente, poucos turnos.
   - Roteiro: texto simples; ferramenta nativa (ler arquivo); ferramenta do Orbit pela ponte
     (`panel_*` abre o painel); aprovação pedida e negada; abort; reinício do app e retomada; troca
     de modelo; troca de provider no meio do chat.
   - Grava um relatório JSON em `.orbit-build/runtime-smoke/<runtime>.json`.
5. **Orçamento de contexto**: teste que mede instruções + definições de ferramentas por runtime.

## 9. Paridade com o openbot

| Opção do openbot | No Orbit | Fase |
| --- | --- | --- |
| Rodar o CLI oficial sem modificar o binário | `cli/resolve.ts` + `cli/spawn.ts` | 1 |
| Status de login, entrar e sair pelo próprio CLI | `auth/` (Claude: `claude auth status` / `auth login`) | 2 |
| Lista de modelos por provider, effort | `listModels`, `setModel` | 2-3 |
| Instruções do app por cima do prompt do CLI | `prompt/runtime-prompt.ts` | 2-3 |
| Ferramentas do app pelo MCP, `tool_search`/`tool_call` | ponte MCP + ferramentas de `tools/load.ts` | 1 |
| Desligar ferramentas e skills nativas que não servem | `NativeToolPolicy` por driver | 2-3 |
| Conjunto MCP fixo (`strictMcpConfig`) | modo "Pelo Orbit" | 2 |
| Aprovação de ferramentas | `permissions/bridge.ts` | 2-3 |
| Retomar a sessão após reinício, trocar modelo sem reiniciar | vínculo de sessão, `setModel` | 2-3 |
| Handoff ao trocar de provider | `session/handoff.ts` | 4 |
| Cliente ACP genérico e agente ACP personalizado (comando do usuário) | `drivers/acp` + `flavors/custom.ts` | 3 / 5 |
| Erros classificados (limite de uso, login, travamento, retry do OpenCode) | `RuntimeErrorKind` | 2-3 |
| Interromper e mandar mensagem no meio do turno (steer) | `abort` (fase 2), `steer` (fase 5) | 2 / 5 |
| Várias contas por provider e rodízio quando uma chega ao limite | pasta de config por conta (`CLAUDE_CONFIG_DIR` etc.) + pool | 5 |
| Leitura de uso e limites da assinatura | evento `rate-limit` + leitura por driver | 5 |
| Gemini, Codex, Grok, Copilot, Cursor, Kimi, Mistral... | um driver ou flavor ACP por CLI | 6 |
| Download gerenciado do CLI com hash de integridade, sem auto-update | `cli/install.ts` | 6 |
| Sandbox do processo (confinamento) | opcional, por plataforma | 6 |
| Login remoto por relay (servidor sem navegador) | fora do escopo: o Orbit roda local; reavaliar com peers | — |

## 10. Licença e termos

- O openbot é PolyForm Noncommercial 1.0.0, que não é compatível com a GPL-3.0 do Orbit. **Não
  copiar código, comentários, testes ou textos.** Ideias e arquitetura não têm direito autoral; a
  implementação deve ser escrita do zero a partir deste plano e da documentação pública de cada CLI
  e protocolo (ACP, MCP, Claude Agent SDK). Assim não há crédito a dar.
- **A confirmar na fase 0:**
  - Licença do `@anthropic-ai/claude-agent-sdk`. Se ela não permitir empacotar com um app GPL, usar
    o `claude` direto pelo protocolo `--output-format stream-json --input-format stream-json`, ou
    carregar o SDK como dependência opcional instalada pelo usuário.
  - Licença do `@agentclientprotocol/sdk` (acho que é Apache-2.0, que é compatível com GPL-3.0).
  - `@modelcontextprotocol/sdk` já está no Orbit.
- **Termos da Anthropic:** a documentação do Claude Code diz que produtos feitos com o Agent SDK
  devem usar chave de API, e que não é permitido rotear requisições pelas credenciais Free/Pro/Max
  em nome de outros usuários. A UI deve mostrar um aviso no runtime Claude e aceitar
  `ANTHROPIC_API_KEY` (o CLI usa a chave antes do login). O Orbit nunca lê, copia ou guarda o token
  do CLI. Ler os termos atuais de cada provider antes de lançar.

## 10.1 Resultados da fase 0 (2026-11-26)

| Pergunta | Resposta | Como foi verificado |
| --- | --- | --- |
| Licença do `@anthropic-ai/claude-agent-sdk` (0.3.332) | Proprietária: "© Anthropic PBC. All rights reserved", uso sujeito aos termos legais da Anthropic. **Não empacotar com o Orbit.** O driver fala direto com o binário `claude` (`--print --input-format stream-json --output-format stream-json`). O binário é instalado pelo usuário e roda como outro programa. | `LICENSE.md` do pacote no npm |
| Licença do `@agentclientprotocol/sdk` (2.12.0) | Apache-2.0, compatível com GPL-3.0. Mesmo assim, o cliente ACP fala JSON-RPC direto (protocolo pequeno), sem depender do SDK. | `npm view` |
| `@modelcontextprotocol/sdk` | MIT, já instalado (1.30.0). Tem o servidor Streamable HTTP. | `node_modules` |
| `ai@7` aceita ferramentas executadas pelo provider? | Sim, mas só com `tools` ausente: `parseToolCall` aceita `providerExecuted && dynamic` quando `tools == null`. Com `tools` presente, um nome desconhecido vira chamada inválida. **O `chat-engine` não passa `tools` a um modelo de runtime**; a ponte MCP recebe o `ToolSet` pelo contexto do turno. | `node_modules/ai/dist/index.js`, `parseToolCall` |
| Flags do Claude Code 2.1.317 | Tem `--append-system-prompt`, `--mcp-config`, `--strict-mcp-config`, `--tools`, `--disallowedTools`, `--permission-prompt-tool`, `--permission-mode`, `--include-partial-messages`, `--resume`, `--session-id`, `--model`, `--effort`, `--setting-sources`. Eventos: `system/init`, `stream_event`, `assistant`, `user` (tool_result), `result`, `rate_limit_event`. `claude auth status` devolve JSON com `loggedIn`. | `claude --help`, tipos públicos do SDK (só leitura) |
| OpenCode 2.0.28 em ACP | `opencode acp`. `loadSession`, `resume`, `close`, MCP por HTTP, imagens. `session/new` devolve `configOptions` com modelo, effort e modo (build/plan). Sem login, lista 11 modelos gratuitos. | handshake real `initialize` + `session/new` |
| `list_changed` do MCP nos CLIs | **Não verificado.** Fase 1 expõe o conjunto ativo + as ferramentas de carga sob demanda; conferir no smoke da fase 2/3. | — |

## 11. Fases

| Fase | Entrega | Pronto quando |
| --- | --- | --- |
| 0. Verificação | Licenças; `providerExecuted` no `streamText` do `ai@7`; `list_changed` no Claude Code e no OpenCode; formato de eventos de cada CLI | Notas escritas neste arquivo, cada dúvida respondida ou marcada. |
| 1. Núcleo | `types`, `registry`, `cli/*`, `session/*`, `model/*`, `tools/mcp-bridge`, `tool-names`, `fake-driver` | `runChat` roda com o driver falso e o painel abre por uma ferramenta do Orbit chamada pela ponte. |
| 2. Claude Code | driver completo: detect, auth, modelos, sessão, retomada, permissões, política nativa, journal, prompt `append`, one-shot | Smoke ao vivo do roteiro da seção 8 passa. |
| 3. ACP + OpenCode | cliente ACP genérico + flavor OpenCode (retries, modelos gratuitos, prompt `per-turn`) | Smoke ao vivo com modelo gratuito passa. |
| 4. UI e integração | Aba Assinaturas (status, versão, entrar/sair, modelos, aviso de termos); seletor de modelo agrupado; badge "assinatura"; handoff; aux; orquestra | Fluxo completo sem terminal; troca API ↔ CLI no mesmo chat. |
| 5. Paridade | várias contas e pool; limites de uso; steer; agente ACP personalizado | Itens da tabela 9 marcados como fase 5 prontos. |
| 6. Mais CLIs | Gemini (ACP), Codex, outros; download gerenciado; sandbox | Um driver novo não muda o núcleo. |

Ordem de trabalho no worktree: fase 0 e 1 primeiro, num branch só. Depois, os drivers de Claude Code
e OpenCode podem andar em paralelo (pastas separadas, nenhum arquivo em comum), e a UI depois que
`packages/shared/src/agent-runtimes.ts` estiver fixo.

## 12. Riscos

- **Comportamento desigual:** cada CLI segue as instruções do Orbit em graus diferentes. Medir com o
  smoke e ajustar o prompt por driver.
- **Mudanças dos CLIs:** formatos de evento e flags mudam. Fixar `minVersion`, testar com CLIs
  falsos e com o smoke, e mostrar "atualize o CLI" em vez de falhar sem motivo.
- **Recursos do Orbit que dependem do loop próprio** (nudges de todo e anti-overclaim, corte de
  contexto por passo, famílias por passo) ficam mais fracos num runtime. Documentar na UI quais modos
  ficam limitados.
- **Revert parcial** se o CLI escrever arquivos por um caminho que o journal não vê (por exemplo um
  `sed -i` no shell). O snapshot de árvore cobre o turno inteiro.
- **Custo de processos:** um processo por sessão ativa. Fechar os ociosos e limitar quantos ficam
  abertos.
