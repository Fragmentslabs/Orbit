# Overlay 2.0 — plano de implementação

Status: rascunho para decisão. Reúne o plano original (Reactive / Contextual / Agentic), as correções da
segunda versão, o que já foi feito e o que as pesquisas mostraram. Onde há número, ele vem de uma medição
citada; onde não há, está marcado como **não medido**.

## Objetivo

Deixar o Overlay quase instantâneo: comandos simples não esperam um LLM, o contexto já chega pronto, a
resposta é curta e pode ser só texto, e o modelo pesado só entra quando a tarefa exige. Tem que funcionar em
máquinas de 8 GB.

## Princípios

1. Código determinístico primeiro; modelo pequeno só quando as regras abstêm; LLM só para o que exige
   raciocínio ou geração.
2. Uma resposta errada e confiante é pior que abster. Confiança de modelo nunca autoriza uma ação de risco.
3. Domínio livre de Electron; portas pequenas e um adaptador por provedor, com testes de conformidade
   (convenção do `CLAUDE.md`).
4. Modelos carregam sob demanda e descarregam quando ociosos. Nada fica residente sem medição de RAM.
5. Texto lido da tela é dado, nunca instrução.

## O que já existe

| Peça | Onde |
|---|---|
| Leitura da seleção (AX/UIA, fallback por clipboard) | `electron/lib/overlay/selection.ts` |
| Leitura da janela da frente injetada antes do modelo, hoje disparada por regex (`wantsScreen`) | `electron/lib/overlay/turn-context.ts`, `chat-engine.ts` |
| Computer use com árvore AX, handles com expiração, diff, política de segurança | `electron/lib/computer/` |
| Motor de chamada de voz com portas de STT, TTS, VAD e fim de turno | `packages/voice-call`, `electron/lib/voice-call` |
| Etapa A: contas instantâneas, chips de sugestão, barra recolhida e arrastável | Mesclada em `homolog`. Verificada só por testes e tipos, não no app rodando |
| Roteador local mínimo (`open_application`, `system_volume`), atrás de `overlay.router`, desligado por padrão | Mesclado em `homolog` (`electron/lib/overlay/router/`). Só macOS. O download do modelo não existe: manifesto marcado como não hospedado |
| PoC do roteador, rodadas 1 a 3 | branch `claude/confident-sammet-bc00d1`, `tools/router-poc/` (não mesclada). Melhor candidato medido: mmBERT-small int8 ajustado (~94% de acerto, ~8 ms, ~730 a 850 MB de RAM em 16 GB). e5-small ajustado empata dentro do ruído no held-out e fica um pouco atrás no resto. Laya descartado por ora (zero-shot 50 a 58%, ajuste fino não terminou) |

## Fases

### Fase 0 — Medir antes de mexer
- Instrumentar o Overlay: tempo até a primeira ação, tempo do chat engine até o primeiro token, RAM em repouso
  e em tarefa. Reusar o formato de log da chamada de voz.
- Gravar falas reais em pt-BR e inglês (usar a bateria de `docs/voice-battery.md`) para o dataset do roteador.
- Medir em uma máquina de 8 GB de verdade. O PoC rodou em 16 GB.

### Fase 1 — Etapa A (mesclada, falta validar)
- Abrir o app e verificar: arrasto e posição salva, hover, clique dos chips, detecção de
  campo de texto, conta falada durante chamada realtime.
- Decidir se `overlay.collapsible` fica ligado por padrão.

### Fase 2 — Roteador e contexto
- Rodada 2 do PoC: mmBERT ajustado, Laya convertido para ONNX e conferido contra o original, FunctionGemma
  só para argumentos, veto do encoder sobre respostas fracas das regras, dataset maior, falas reais.
- Porta `IntentRouter` em produção, com adaptador de regras e adaptador de encoder carregado sob demanda.
  Base de partida do PoC: regras de alta precisão mais e5-small quantizado, com abstenção.
- Registro de ações nativas (abrir app, URL, volume, mídia) com schema, validação, nível de risco e retorno
  estruturado. Índice de apps instalados por plataforma, com fuzzy match.
- Trocar a regex `wantsScreen` por decisão do roteador sobre o que injetar: app ativo, seleção e janela.
- `TaskContext`: registrar as últimas ações do Overlay para o turno seguinte.

### Fase 3 — Comunicação e permissões
- Toggle Voz/Texto que muda o prompt e o pipeline, não só esconde o áudio. Respostas curtas em texto.
- Permissão por voz com níveis de risco: volume e mídia direto; abrir app ou URL novo com aviso; digitar,
  clicar, apagar e enviar com confirmação. O "sim" vale só dentro de uma janela curta e ligado a uma pergunta
  específica. Ações destrutivas exigem mais do que voz. Lembrar a aprovação por app na sessão. Não tocar nas
  negações duras de `computer/safety.ts`.

### Fase 4 — Stand-by e wake word
- Protótipo com sherpa-onnx KWS (já no stack); plano B openWakeWord. Medir CPU, bateria e falsa aceitação
  com "Orbit" em pt-BR antes de qualquer decisão.
- Pipeline em estados: VAD barato sempre ligado, depois wake word, depois STT só enquanto acordado, depois
  volta ao stand-by por tempo. Tools de "standby" e "desligar", chamáveis por voz.
- Desligado por padrão, com indicador visível. Decidir comportamento em chamada e com fone Bluetooth.

### Fase 5 — Confiabilidade do computer use
Ideias vindas da comparação com OpenEyes, Skyvern e outros. Todas em `electron/lib/computer/`; só começam
depois de a Fase 1 mesclar, porque mexem em arquivos que a etapa A não toca, mas o `act.ts` precisa ser lido.

| # | Item | Fonte da ideia | Esforço estimado |
|---|---|---|---|
| 1 | Verificação por expectativa declarada (`expect`: elemento aparece, some ou rótulo bate) | OpenEyes, MIT | 1 a 2 dias |
| 2 | Registro de entrega por ação: canal usado, se mexeu no cursor, se foi verificada | OpenEyes, MIT | meio dia |
| 3 | Retry em degraus (acessibilidade antes de mouse real), com orçamento de uso do ponteiro | OpenEyes, MIT | baixo a médio, depende do 1 |
| 4 | Espera de estabilidade da árvore antes de reler, em vez de atraso fixo | Skyvern, AGPL: só reimplementar | baixo |
| 5 | Verificador de meta final (uma chamada de modelo barata) | Skyvern, AGPL: só a ideia | médio |
| 6 | OCR como fallback para apps sem acessibilidade útil (Electron, canvas) | OpenEyes | 3 a 5 dias; verificar antes se há OCR no macOS |

### Fase 6 — Interface e Smart Suggestions
- Pílula no topo central, multiplataforma, posição configurável. No macOS, abaixo ou ao lado do notch, sem
  fingir que sai do hardware.
- Sugestões automáticas só depois de a percepção estar confiável. Começar com resultados instantâneos.
- Percepção contínua (estado vivo da tela) só se a Fase 0 mostrar que a leitura sob demanda não basta. Ela
  custa ao app do usuário (a árvore de Chromium é ligada e desligada por isso).

## Fora do plano, por ora
- Jev como dependência: é uma API remota e paga, e o repo do Jevtronics não tem licença. Serve de referência.
- IRIS: sem licença, e roda Whisper em loop.
- Laya como roteador padrão: só depois do benchmark da rodada 2.

## Critérios de sucesso

| Métrica | Meta inicial |
|---|---|
| Regras (roteamento) | P95 abaixo de 10 ms |
| Ação local simples | P95 abaixo de 100 ms |
| Conta | P95 abaixo de 50 ms |
| Respostas rápidas erradas em `unknown` e `complex_agent_task` | zero nos testes críticos |
| RAM extra do roteador, 8 GB | a definir depois da medição real (o e5 quantizado mediu cerca de 820 MB em 16 GB) |
| Ação destrutiva sem autorização | zero |

## Decisões em aberto

1. Aceitar o custo de RAM do encoder em 8 GB ou ficar só com regras em máquinas pequenas?
2. `overlay.collapsible` ligado por padrão?
3. Wake word ligada por padrão ou opt-in?
4. Quem escreve e revisa o dataset do roteador (hoje uma pessoa escreveu tudo)?
