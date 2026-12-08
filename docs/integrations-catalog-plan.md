# Plano: catálogo de integrações (Supabase, Notion, Figma…) na página de Ferramentas

Status: plano, nada implementado. Escrito em 2026-12-04 a partir de uma leitura do Orbit
(`feat/design-canvas-polish`), do openbot (`main`, `78ad15d10`, em `~/Projects/openbot`) e do Hermes
(`~/.hermes/hermes-agent`, MIT).

## 1. Ideia central

**Uma "integração" é um servidor MCP curado.** O Orbit já sabe falar com servidores MCP, inclusive com
OAuth. O que falta é a vitrine: uma lista de apps conhecidos, cada um com um botão "Conectar" que
dispensa a pessoa de achar a URL, escolher o transporte e colar cabeçalhos.

Os dois projetos de referência chegaram à mesma forma:

| | openbot | Hermes |
| --- | --- | --- |
| Formato | `resources/plugin-catalog/<slug>/<versão>.json` + `catalog.json` com `detailSha256` | `optional-mcps/<slug>/` com manifesto YAML (`manifest_version: 1`) |
| Tamanho | ~255 entradas, 221 com login por link (OAuth) | 66 entradas |
| Quem aprova | quem faz o merge no repositório | idem ("presença no diretório = aprovação") |
| Autenticação | `auth[]`: `link` (OAuth no navegador), `key` (chave), `local` (passos manuais, ex.: Figma desktop) | `auth.type`: `oauth`, `api_key`, `none`; bloco `oauth` pré-registrado para quem não aceita registro dinâmico |
| Extras | prompts de exemplo, ícone, categoria, links de privacidade e termos | seleção de ferramentas na instalação, `suggest` (palavras-chave e hosts que sugerem a integração no chat) |

## 2. O que o Orbit já tem (e não deve ser refeito)

- `electron/lib/mcp/index.ts`: cliente MCP (http e stdio), reconexão com backoff, `authorizeMcp`,
  `saveMcpConfig`, `listMcpStatus`.
- `electron/lib/mcp/oauth.ts`: OAuth com registro dinâmico (RFC 7591) e *loopback*; `McpOAuthConfig`
  aceita `clientId`/`clientSecret`/`scope` para provedores que recusam registro dinâmico.
- `packages/shared/src/mcp.ts`: `McpServerConfig`, `McpServerStatus` (`usesOAuth`, `authorized`).
- Ferramentas `mcp_connect`/`mcp_update`/`mcp_servers` e o cartão de proposta
  (`src/components/mcp-proposal-card.tsx`): o agente propõe, a pessoa aceita.
- A aba **Integrações** (`mcp-skills-panel.tsx`, `INTEGRATIONS`, `IntegrationCard`) existe, mas só tem
  duas integrações próprias (Nodara e Fracta), com API dedicada cada uma. Não é genérica.
- Seções da página: `integrations | mcp | skills | hooks | specialists`
  (`stores/tools-nav-store.ts`).

Ou seja: **não há protocolo novo a construir.** O trabalho é catálogo + interface + segurança.

## 3. Desenho

### 3.1 Manifesto (em `packages/shared/src/integrations.ts`)

Tipos próprios, com validação zod. Campos mínimos:

```ts
interface IntegrationManifest {
  slug: string                 // "notion"
  name: string
  tagline: string              // uma linha
  category: "productivity" | "coding" | "design" | "data" | "comms" | "dev-ops" | "other"
  icon: string                 // arquivo local em resources/, nunca URL remota
  server: { type: "http"; url: string } | { type: "stdio"; command: string; args: string[] }
  auth: AuthMethod[]           // ver abaixo
  oauth?: { clientName?: string; scope?: string }   // sem segredo no manifesto
  prompts?: string[]           // exemplos que preenchem o campo de chat
  links?: { site?: string; docs?: string; privacy?: string }
  suggest?: { keywords: string[]; hosts: string[] }  // fase 4
}
type AuthMethod =
  | { kind: "oauth" }                                       // fluxo existente do Orbit
  | { kind: "oauth-preregistered"; howTo: string }          // pessoa cola clientId/secret
  | { kind: "key"; header?: string; env?: string; label: string; helpUrl?: string }
  | { kind: "local"; steps: string[]; docsUrl?: string }    // app local que precisa estar aberto
```

`AuthMethod` é lista porque algumas entradas têm mais de um jeito (o openbot tem 4 com `link` + `key`).

Os manifestos ficam como JSON em `apps/desktop/resources/integrations/<slug>.json`, empacotados no
app, sem busca remota na primeira versão. Atualizar o catálogo é atualizar o app.

### 3.2 Estado e conexão

A integração **não cria um segundo registro de conexões**. Ela é uma `McpServerConfig` com
`name = slug` gravada pelo mesmo `saveMcpConfig`. O cartão deriva o estado de `listMcpStatus()`:

| Estado do cartão | Origem |
| --- | --- |
| Disponível | nenhum servidor com esse `slug` |
| Conectando / Conectado (N ferramentas) | `McpServerStatus.state` e `toolNames.length` |
| Precisa entrar | `unauthorized` ou `usesOAuth && !authorized` |
| Erro | `error` traduzido (já existe `describeOAuthError`) |
| Desativado | `enabled: false` |

Um servidor MCP que a pessoa já tinha criado à mão com a mesma URL é reconhecido pela URL e aparece
como conectado no cartão (evita duplicar).

### 3.3 Interface (aba Integrações)

- Topo: busca + filtro por categoria. Abaixo: "Conectadas" primeiro, depois "Disponíveis".
- Nodara e Fracta continuam como "Oficiais Fragments" no alto, sem mudança de código deles.
- Cartão: ícone, nome, tagline, selo de estado, botão do estado (Conectar / Entrar / Desconectar).
- Clicar abre um detalhe: o que o agente passa a poder fazer, ferramentas (depois de conectar), prompts
  de exemplo, links de privacidade/termos, escolha de modo de permissão (`permissionMode` existente).
- Os textos entram em `pt-BR.json` e `en.json` (nada de chaves novas por integração: o texto do
  manifesto é o do catálogo, em inglês, com tradução só do que é da interface).

### 3.4 O agente enxerga as integrações

- `mcp_servers` já lista o que está conectado. Acrescentar uma ferramenta de leitura
  `integrations_available` (slug, nome, tagline, estado) para o agente dizer "dá para conectar o
  Notion" e, se a pessoa concordar, chamar o `mcp_connect` existente, que mostra o cartão de
  proposta. Segue a regra atual: **o agente só propõe, quem aceita é a pessoa.**

## 4. Segurança (o ponto mais caro de errar)

1. **Catálogo fechado.** Só entra entrada por PR. Sem catálogo da comunidade nem download de
   manifesto em runtime na v1. O Hermes tem a mesma regra e o openbot confere um hash do detalhe.
2. **Validar entradas `stdio`** antes de salvar e antes de subir o processo, como o Hermes faz em
   `mcp_security.py`: recusar intérprete de shell com script inline, padrões de saída de rede
   (`curl`, `wget`, `nc`, `/dev/tcp`) e escrita em superfícies de persistência (`~/.ssh`,
   `authorized_keys`, `sudoers`, PAM). Vale também para servidores criados à mão, não só para o
   catálogo. Escrever do zero, com testes.
3. **Segredos.** Chaves de API e `clientSecret` não ficam no manifesto nem no JSON de configuração em
   texto puro se houver alternativa. Verificar hoje onde `mcp-config.json` guarda `headers`/`env`/
   `clientSecret` e, se for texto puro, mover para o armazenamento seguro do sistema
   (`safeStorage` do Electron) antes de lançar integrações com chave.
4. **Escopo mínimo.** Mostrar na tela de conexão o que o login vai permitir (escopos) e começar com
   `permissionMode: "ask"` para ferramentas que escrevem. Servidores como Supabase e Notion
   executam ações destrutivas; o padrão não pode ser `full`.
5. **Ícones locais.** Nada de carregar imagem de domínio de terceiro no app (vazaria que a pessoa
   abriu a aba).

## 5. Primeiras integrações

URLs conferidas nas leituras desta sessão; as marcadas "confirmar" não foram verificadas.

| App | Servidor | Login | Observação |
| --- | --- | --- | --- |
| Notion | `https://mcp.notion.com/mcp` (http) | OAuth no navegador | Presente no openbot. |
| Supabase | `https://mcp.supabase.com/mcp` (http) | OAuth no navegador | Presente no openbot. Escolher projeto específico e começar em somente leitura, se o servidor aceitar. |
| Linear | `https://mcp.linear.app/mcp` (http) | OAuth com registro dinâmico | Presente no Hermes. |
| Figma (app local) | `http://127.0.0.1:3845/mcp` (http) | `local`: passos manuais | Presente no openbot. Só lê (layout, variáveis, captura); exige Dev ou Full seat e o app aberto. |
| Figma (remoto) | **confirmar** | `oauth-preregistered` | O próprio código do Orbit registra que o Figma responde 403 em `/register`: exige criar um app OAuth e colar `clientId`/`clientSecret`. É o caso que justifica o `AuthMethod` pré-registrado. |
| GitHub, Stripe, Vercel, Slack, Google Drive/Calendar | **confirmar** cada URL | variado | Stripe e Vercel existem nos dois catálogos; checar no manifesto de origem antes de copiar a URL. |

Observação: o Orbit já tem Figma, Supabase e Google Drive conectados **como conectores do Claude Code**
neste ambiente; isso é do ambiente de desenvolvimento, não do app, e não vira integração do Orbit.

## 6. Fases

| Fase | Entrega | Pronto quando |
| --- | --- | --- |
| 0 | Auditar `mcp-config.json` (onde ficam segredos) e `oauth.ts` (renovação do token, porta do loopback). Decidir `safeStorage`. | Decisão escrita; lista do que migrar. |
| 1 | Tipos + zod em `packages/shared`, carregador de manifestos, validação `stdio`, 5 manifestos (Notion, Supabase, Linear, Figma local, um com chave). Testes de manifesto e de validação. | `listIntegrations()` devolve o catálogo com estado derivado do MCP. |
| 2 | Interface: busca, categorias, cartão genérico, detalhe, conectar/entrar/desconectar, fluxo de chave e de passos locais. Textos pt-BR/en. | Conectar Notion e Supabase ponta a ponta num app Electron de verdade. |
| 3 | `integrations_available` + integração com o cartão de proposta do `mcp_connect`. Escolha das ferramentas que ficam ativas (como o Hermes faz na instalação). | O agente sugere e a pessoa aceita no chat. |
| 4 | `suggest` (palavras-chave e hosts), prompts de exemplo no compositor, catálogo ampliado (30–60 entradas), Figma remoto. | Sugestão aparece quando a conversa menciona o app. |
| 5 | Avaliar catálogo atualizável fora do app (assinado, com hash). | Só se a v1 provar que atualizar com o app é pouco. |

## 7. Licença

- **openbot** é PolyForm Noncommercial 1.0.0, incompatível com a GPL-3.0 do Orbit: **não copiar
  arquivos do catálogo, textos de descrição, prompts de exemplo nem código.** URLs públicas de
  servidores MCP e nomes de apps são fatos e podem ser usados, mas descrições e taglines devem ser
  escritas do zero a partir da documentação de cada fornecedor.
- **Hermes** é MIT, então ideias e estrutura podem ser adotadas com o aviso de copyright, se algo for
  copiado literalmente (os padrões de `mcp_security.py` merecem ser reescritos, não colados, por ter
  uma lista de IOC de uma campanha específica).
- Ler os termos de cada fornecedor sobre acesso por agentes antes de listar (mesma cautela do
  `agent-runtimes-plan.md`, seção 10).

## 8. Perguntas em aberto

1. **Segredos hoje:** `mcp-config.json` guarda `clientSecret`/`headers`/`env` em texto puro? (Fase 0.)
2. **Escopo da v1:** só servidores remotos (http + OAuth/chave), deixando `stdio` (que exige Node/Bun
   instalado — o openbot gastou um plano inteiro nisso, `plans/003`) para depois?
3. **Mobile:** as integrações aparecem no companion? `tools.localOnlySections` já esconde
   `integrations` fora do desktop; manter assim na v1.
4. **Hermes como runtime:** "ter como base o Hermes" também quer dizer rodar o agente Hermes como
   runtime (como Claude Code e OpenCode em `agent-runtimes/`)? Este plano só cobre o catálogo.
