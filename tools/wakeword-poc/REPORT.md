# Wake word "Orbit" em stand-by — PoC (fase 4 do Overlay 2.0)

Pergunta: dá para ter, sempre ligado e quase de graça em CPU/bateria, uma palavra de ativação local "Orbit" que funcione para quem fala português do Brasil e inglês, antes de ligar o STT local?

**Resposta curta.**

- O **spotter de palavras-chave do sherpa-onnx** (modelo inglês GigaSpeech, 6 MB, int8) é **viável como primeiro estágio**. Ele usa o binding Node que o app já tem (`sherpa-onnx-node`), sem dependência nativa nova. Com `threshold 0.3`, `boost 1.0` e variantes fonéticas pt-BR escritas à mão, o resultado em **áudio sintético** foi:
  - **0,36 falsos aceites por hora** em 5,5 h de fala sem a palavra;
  - detecção em fala limpa de **~80 %** (vozes de inglês e a voz pt-BR do macOS) e **~50 %** (vozes pt do Supertonic);
  - caindo para **~25 %** com ruído a 10 dB de SNR.
- O ponto fraco é **ruído e sotaque**, não CPU. A palavra tem **uma só raiz**, então não distingue "Orbit" de "orbital"/"órbita" (~65 % de disparo).
- **openWakeWord** só funciona aqui com um head treinado por nós em TTS sintético. Ele detecta muito bem (86–99 % mesmo com ruído), mas **não chega a ≤ 1 falso aceite/h** (3,7/h com ~2 h de negativos de treino), dispara em ruído de sala estacionário e tem **licença dos arquivos de features sem resolução**. Fica como plano B, não como recomendação.
- **Nada disso foi medido com voz humana nem microfone real.** Os números abaixo dizem como os candidatos se comparam entre si e onde quebram; não dizem a taxa de campo.

> Tudo é **sintético**: vozes `say` do macOS e do Supertonic, ruído e "microfone de notebook" simulados por filtros. Não houve gravação nem microfone aberto. Usuários e microfones reais são **desconhecidos**.

Máquina das medições de CPU/RSS: Apple M5, 10 núcleos, 16 GB, macOS 26.4 (Darwin 25.4.0), Node 24.19.0, `sherpa-onnx-node` 1.13.8, `onnxruntime-node` 1.30.0. Os benchmarks rodaram com a máquina quase ociosa (load average 1–3). As avaliações de acurácia rodaram em paralelo e às vezes com a máquina saturada por outras sessões; isso afeta só o tempo de parede, não os resultados.

## 1. O que foi construído

Tudo em `tools/wakeword-poc/` (nada em `apps/`). Ver `README.md` para reproduzir.

| Peça | Arquivo |
|---|---|
| Porta `WakeWordDetector` (frames PCM16 16 kHz → detecções com `score` e `timestampMs`; `accept` assíncrono porque o ONNX Runtime do Node é) | `src/ports/wake-word-detector.ts` |
| Adapter sherpa-onnx KWS | `src/adapters/sherpa-kws-detector.ts` |
| Adapter openWakeWord (front-end ONNX em Node + head treinado aqui) | `src/adapters/openwakeword-*.ts`, `python/train_head.py` |
| Decorator com gate (Silero VAD ou energia) à frente de qualquer detector | `src/adapters/gated-detector.ts`, `energy-gate.ts` |
| Suíte de conformidade compartilhada (silêncio, frames vazios/pequenos, qualquer tamanho de frame, não dispara antes da palavra, `reset`, `dispose`) | `test/support/conformance.ts` |

`npm test`: **30/30** passam (sherpa zh-en, sherpa GigaSpeech, openWakeWord, Silero-gated e energy-gated). As fixtures são sintetizadas com `say` na hora, nada é commitado.

### Modelos e licenças (o que foi possível verificar)

| Componente | Tamanho | Licença |
|---|---|---|
| sherpa-onnx (código) | — | Apache-2.0 |
| KWS Zipformer **GigaSpeech 3.3M** (`kws-models`, sha256 conferido). Usado: encoder/decoder/joiner int8 | 6,0 MB | README do pacote diz Apache-2.0. Treinado em GigaSpeech XL; **termos de uso dos dados a verificar** antes de distribuir pesos |
| KWS Zipformer **zh-en 3M 2025-12-20** (tokens = fonemas ARPAbet; léxico `en.phone`) | 5,2 MB | **Nenhum arquivo de licença no pacote: desconhecida**, checar o model card |
| Silero VAD | 0,6 MB | MIT (já é baixado pelo app) |
| openWakeWord (código) | — | Apache-2.0 |
| openWakeWord `melspectrogram.onnx` + `embedding_model.onnx` (v0.5.1) | 2,4 MB | O README diz que *todos* os modelos pré-treinados do release são **CC BY-NC-SA 4.0**; o embedding deriva do Google speech_embedding (Apache-2.0). **Ambíguo: não usar em produto sem resolver** |
| Modelos de palavra pré-treinados do openWakeWord (`hey_jarvis` etc.) | — | **CC BY-NC-SA 4.0 (não comercial): excluídos**. Não existe modelo "orbit" |
| Head "orbit" do openWakeWord | 2,2 MB (JSON) | Nosso, treinado aqui com TTS. Não commitado (git-ignored) |
| Porcupine | — | Fora de escopo (custo) |

Frases de teste: pesos do Supertonic são OpenRAIL-M (usados só para gerar áudio de teste local); vozes `say` da Apple só para teste interno. Nenhum áudio foi commitado.

### Como o sherpa foi configurado (tokenização)

O spotter é *open-vocabulary*: a palavra é uma linha de tokens. Foram usadas duas famílias de modelo.

- **GigaSpeech (BPE)**: tokens gerados com o `bpe.model` do pacote (`scripts/bpe_tokens.py`, equivalente a `sherpa-onnx-cli text2token --tokens-type bpe`):
  - Inglês: `▁OR B IT` (ortografia "orbit") e `▁OR ▁BI T` ("or bit").
  - pt-BR "órbite" (escrito à mão): `▁OR B I T E`, `▁OR ▁BI T E`.
  - Variantes **"tchi"** (candidato `giga-pt`): `▁OR ▁BE A CH`, `▁OR B E A CH`, `▁OR ▁BI CH`, `▁OR B I CH`. O "bit" brasileiro termina em africada (/tʃi/), e o modelo "ouve" essas peças. Foram descobertas decodificando o modelo como ASR comum (`scripts/probe-decode.ts`): a voz pt do Supertonic sai como "A R T OF BE A CH". **Atenção:** essas variantes foram escolhidas olhando as mesmas vozes sintéticas que depois são avaliadas, então o ganho no pt Supertonic (28 % → 49 %) é *in-sample* e otimista.
- **zh-en (fonemas)**: o léxico lista `ORBIT = AO1 R B AH0 T`. Variantes: `AO1 R B AH0 T`, `AO1 R B IH0 T` (inglês) e `AO1 R B IH0 CH IY0`, `AO1 R B IY0 CH IY0` (pt-BR "tchi").

Parâmetros varridos: `keywordsThreshold` 0,1–0,5, `keywordsScore` (boost) 0,5–3, `numTrailingBlanks` 1–3. O boost alto *piorou* o GigaSpeech (boost 3: ~78 % em inglês contra ~90 % com 1,5); o melhor foi boost 1,0. Mais trailing blanks não ajudou (GigaSpeech com 2: igual; zh-en com 3: pior).

## 2. Conjunto de áudio (sintético)

Gerado de forma determinística por `scripts/plan-jobs.ts` + `gen-audio.ts` (2011 clipes, 16 kHz mono).

| Conjunto | Clipes | Detalhe |
|---|---|---|
| Positivos | 828 | "Orbit", "Hey/Hi/OK Orbit", "Hey, Orbit.", "Orbit, open the browser…", "Ei/Oi/Olá Orbit", "Orbit, abre o Spotify", variantes ortográficas pt ("Órbit", "Orbite"), frase no outro idioma. Velocidades 0,85/1/1,25 (`say`) e 1/1,25 (Supertonic) |
| Quase-acertos | 278 | "orbita", "órbita", "orbitar", "or bit", "ou bit", "ó bit", "rabbit", "a bit", "habit", "orbital", "exorbitant", "Orbitz", "Corbett", "morbid", "arbitrário"… |
| "Orbit" no meio de frase | 54 | em inglês e português (o nome do produto e a palavra comum) |
| Negativos (fala sem a palavra) | **5,35 h** (851 parágrafos) | pt 2,5 h e en 3,0 h de fluxo contínuo. Texto lido: strings de i18n e docs do próprio repo, com toda frase que contém "orbit" removida |

- **Vozes**: `say` Samantha, Daniel (GB), Karen (AU), Moira (IE), Tessa (ZA), Rishi/Tara/Aman (IN), Fred, **Luciana (pt-BR, a única voz pt-BR do macOS)**, Joana (pt-PT, só estresse de sotaque), Mónica/Paulina (es, estresse de sotaque). Supertonic 3: F1–F5 e M1–M5, em `en` e `pt`.
- **Condições** (simuladas, determinísticas, `src/audio/conditions.ts`):
  - `clean`;
  - `laptop`: reverb de sala pequena, passa-faixa ~180 Hz–5,5 kHz, ruído rosa a 25 dB, AGC e soft clip;
  - `pink10`: ruído rosa a 10 dB de SNR;
  - `babble10`: quatro falas sobrepostas a 10 dB;
  - `music10`: acordes sintéticos a 10 dB;
  - `far`: falante distante e baixo (reverb de 0,6 s, −18 dB, ruído a 15 dB).
  - Música real, TV real, tosse, teclado e voz de criança **não** estão no conjunto.
- **Texto único limitado**: ~15 mil palavras pt (~1,7 h) e ~31 mil en (~3,5 h). Vozes diferentes releem parte do mesmo texto; as horas de negativos são de *áudio*, não de texto novo. O vocabulário é de documentação técnica/UI, longe de conversa, TV ou podcast.

## 3. Resultados

Taxas: % de clipes com detecção, intervalo de Wilson 95 %. Fonte: `results/comparison.md` (todas as vozes e só vozes retidas), dados brutos em `results/raw/`.

### 3.1 Candidato recomendado: sherpa GigaSpeech + variantes pt ("giga-pt"), threshold 0,3, boost 1,0

Detecção por grupo de vozes (todas as vozes, exceto onde indicado):

| Condição | en `say` US/GB/AU/IE/ZA | en Supertonic | en-IN `say` | **pt-BR `say` (Luciana)** | **pt Supertonic** | pt-PT (Joana) | sotaque es |
|---|---|---|---|---|---|---|---|
| clean | 79 % (72–84) | 76 % (70–81) | 47 % (37–57) | 79 % (64–89) | 49 % (43–55)* | 36 % | 20 % |
| laptop | 46 % | 76 % | 37 % | 56 % (41–71) | 55 % (49–61)* | 0 % | 0 % |
| music10 | 87 % | 80 % | 41 % | 77 % | 57 %* | 13 % | 15 % |
| pink10 (10 dB) | 24 % | 67 % | 22 % | 15 % | 37 %* | 3 % | 0 % |
| far | 28 % | 65 % | 20 % | 8 % | 41 %* | 0 % | 0 % |

\* in-sample (variantes ajustadas nessas vozes). Com `giga-all` (sem as variantes "tchi") o pt Supertonic ficava em 28 % (clean) e 27 % (laptop).

- **Falsos aceites** (fala sem a palavra, `clean`): **2 em 5,49 h = 0,36/h** (pt 0,80/h, en 0). Com `laptop`: 2 em 5,49 h. Limite superior de 95 % (Poisson): ~1,1/h.
  - Com ruído sobreposto aos negativos (`giga-all`, 40 % do conjunto, 2,2 h por condição): `pink10` 3 FA (**1,4/h**), `babble10` 0, `music10` 0.
- **O limiar ≤ 1 FA/h foi atingido só em fala limpa/laptop**, com intervalo de confiança largo. Em ruído rosa a 10 dB, não.
- **Latência após o fim da palavra** (clean, "Orbit" por último): **mediana ~430 ms, p90 ~590 ms**. Vem do chunk de 16 frames do modelo e dos *trailing blanks*. O modelo zh-en com chunk 8 deve ser mais rápido, mas **não foi avaliado em acurácia**.
- **Quase-acertos**, separados por som:

  | Tipo | Exemplos | Dispara |
  |---|---|---|
  | Som diferente | "a bit", "rabbit", "habit", "ou bit", "ó bit", "or but", "arbitrário", "ei, tudo bem" | **0–1 %** |
  | Mesma raiz | "orbital", "órbita", "orbitar", "orbitando", "exorbitant", "Orbitz", "Corbett", "or bit", "o bit" | **62–67 %** |

  - "Orbit" no meio de uma frase é detectado em 69–78 % dos casos. Isso é *correto* para o nome do produto e *errado* para "o satélite está em orbit".
  - **Uma palavra de ativação de uma só palavra não separa "Orbit" de "órbita"/"orbital".** Precisa de verificação posterior (ver §5).
- **O que cai**:
  - **Sotaque**: indiano 47 %, pt-PT 36 %, espanhol 20 %.
  - **Fala rápida**: em inglês 93 % → 79 % (1,0× → 1,25×); no Supertonic pt, 60 % → 28 %.
  - **Ruído**: pink10 e distância derrubam para ~25 %.
  - **Frases pt**: variam muito ("Ei Orbit" 74 %, "Olá Orbit" 30 %, "Orbit, abre o Spotify" 26 %), então a palavra aparentemente é fraca quando vem encadeada.
  - A variância entre vozes TTS é enorme (en `say`: Samantha 100 %, Karen/Moira 97 %, Daniel/Rishi 53 %, Tara/Fred 33 %). **Isso sugere alta variância entre humanos reais; não há como estimar a média.**

### 3.2 Comparação entre candidatos (vozes retidas, `clean`, detecção %)

| Candidato (threshold/boost) | en `say` | en Supertonic | Luciana | pt Supertonic | FA/h (todos) | latência p50/p90 |
|---|---|---|---|---|---|---|
| sherpa **giga-pt** 0,3/1,0 | 85 | 80 | 79 | 53* | **0 em 3,6 h (limite <0,9/h)**; laptop 0,28/h | 430/590 ms |
| sherpa giga-all 0,25/1,0 | 87 | 78 | 85 | 28 | 0 em 3,6 h; laptop 0,57 | 420/560 |
| sherpa giga-all 0,4/1,0 | 76 | 74 | 72 | 21 | 0; sentença 67 % | 420/560 |
| sherpa **zh-en** 0,2/1,5 (fonemas) | 83 | 64 | 72 | 32 | **2,27/h** | 450/570 |
| sherpa zh-en 0,3/1,5 | 67 | 60 | 59 | 28 | 0,57/h | 450/580 |
| openWakeWord head 0,99 | 85 | 68 | 77 | 88 | **3,69/h** (pt 1,2; en 5,9) | −60/230 |
| openWakeWord head 0,995 | 79 | 66 | 72 | 82 | 3,12/h | −50/230 |

\* in-sample.

- Horas de negativos nas vozes retidas: 3,6 h (sherpa) e 3,5 h (openWakeWord, só `say`). Nos números "todas as vozes" o giga-pt ficou em 0,36/h.
- Sherpa zh-en (fonemas) é **claramente pior que o GigaSpeech em falsos aceites no pt** (4,2/h vs 0/h no mesmo limiar). Descartado.
- **openWakeWord** (head treinado aqui com 11 vozes de treino, ~2 h de negativos, mineração de negativos difíceis testada sem ganho na validação):
  - Detecta bem em todas as condições, inclusive ruído: pink10 86–100 %, `far` 83–100 % (limiar 0,995 a 0,95).
  - **Cuidado ao ler isso:** é sintético-para-sintético. Treino e teste usam os mesmos dois motores TTS e o mesmo simulador de ruído, só com vozes diferentes. O sherpa é zero-shot e não tem essa vantagem. A generalização para voz humana é **desconhecida** e é o risco clássico desse método.
  - FA/h de **3,1–3,7** mesmo no limiar mais alto, e no benchmark de CPU ele disparou **33 vezes em 90 s de ruído rosa estacionário a −49 dBFS** (limiar 0,9). Faltaram negativos de "só ruído de sala" no treino. Corrigível com dados, mas **não chega a ≤ 1 FA/h nesta rodada**.
  - Latência ≈ 0 (dispara no fim da palavra).
  - O front-end custa mais CPU (abaixo) e a licença dos arquivos de features é ambígua.

### 3.3 CPU, memória, startup (`results/bench.json`, 1 thread, áudio sintético em tempo real, 90 s por medição)

| Pipeline | CPU (% de 1 núcleo) | CPU-s por hora de áudio | RSS estável* | Pico RSS* | Modelo | Startup |
|---|---|---|---|---|---|---|
| Silero VAD sozinho | 2,0 % | 73 | 145 MB | 148 MB | 0,6 MB | 24 ms |
| KWS GigaSpeech int8 | **4,1 %** | 148 | 175 MB | 176 MB | 6,0 MB | ~450 ms |
| KWS zh-en int8, chunk 16 | 4,0 % | 144 | 171 MB | 171 MB | 5,2 MB | ~430 ms |
| KWS zh-en int8, chunk 8 | 6,0 % | 214 | 172 MB | 172 MB | 5,2 MB | ~430 ms |
| openWakeWord (features + head) | **7,2 %** | 260 | 156 MB | 165 MB | 4,5 MB | ~75 ms |
| GigaSpeech atrás do **Silero**, 10 % de fala (gate aberto 15 %) | 2,6 % | 93 | 177 MB | 189 MB | 6,6 MB | ~445 ms |
| idem, 30 % de fala (gate aberto 39 %) | 3,4 % | 121 | 185 MB | 196 MB | 6,6 MB | ~445 ms |
| idem, 100 % de fala | 5,6 % | 202 | 214 MB | 219 MB | 6,6 MB | ~455 ms |
| GigaSpeech atrás do **gate de energia**, silêncio | **0,4 %** | 14,5 | 167 MB | 171 MB | 6,0 MB | ~440 ms |
| idem, 10 % de fala (gate aberto 15 %) | **1,0 %** | 35 | 175 MB | 180 MB | 6,0 MB | ~440 ms |
| idem, 30 % de fala (gate aberto 38 %) | 1,8 % | 65 | 190 MB | 190 MB | 6,0 MB | ~445 ms |

\* RSS inclui ~113 MB do próprio processo Node (a parte do modelo é o resto).

- Modo "não em tempo real" (sem espera entre frames): o mesmo GigaSpeech custa só **56 CPU-s/h (1,5 %)**. Em tempo real cai a 148: ~2,7× mais, pelos acordares a cada 32 ms e CPU em frequência baixa. **O número de tempo real é o que vale para o stand-by.**
- **Energia (J/bateria) é desconhecida**: `powermetrics` exige sudo (não usado). O que existe aqui é CPU-segundos por hora de áudio e % de núcleo, no Node, numa thread, no M5. Nada de Windows/Linux/Intel, nem de núcleo de eficiência vs desempenho.
- Os 14,5 CPU-s/h do gate de energia no silêncio são quase só o laço de timers do Node. No app seria o callback de áudio nativo, **valor não medido**.

## 4. VAD na frente vs detector em todo frame

Custos medidos: Silero ≈ 73 CPU-s/h, detector ≈ 148 CPU-s/h. A conta do gate é `C_gate + d × C_det`, onde `d` é a fração do tempo com o gate aberto.

- **Gate Silero**: o ponto de equilíbrio é `d = 1 − 73/148 ≈ 50 %` (confere: 30 % de fala → 39 % aberto → 121 vs 148, ganho de 18 %; 100 % → 202, **pior** que sem gate). **O Silero sozinho já custa metade do detector, então o ganho máximo é ~50 %** (silêncio total: 73 vs 148). Em silêncio profundo, 73 CPU-s/h = 2 % de um núcleo continuam sendo gastos.
- **Gate de energia** (média móvel do piso de ruído + margem de 9 dB; `src/adapters/energy-gate.ts`): quase de graça. Com 10 % de atividade (gate aberto 15 % por causa de pré-roll 400 ms + hangover 600 ms) o pipeline fica em **~1 % de um núcleo (35 CPU-s/h, −76 % vs 148)**; com 30 %, −56 %.
  - A conta é `d ≈ atividade + 0,5 s por ativação`. O gate de energia **abre com qualquer barulho** (TV, porta, teclado). Num ambiente real o `d` tende a ser bem maior que o do áudio de teste, cujo ruído de fundo é rosa estacionário. **A fração real de gate aberto é desconhecida.**
- **Efeito do gate na acurácia** (GigaSpeech 0,3/1,0 em todo o conjunto): detecção parecida, com perda visível só em Luciana/laptop (36 % → 15–18 %). FA/h 0,36 sem gate; 1,09 (Silero) e 0,55 (energia). **Com 2–6 eventos, a diferença está dentro do ruído estatístico.** O gate reinicia o estado do detector a cada abertura e reproduz o pré-roll.
- **Duty-cycle implicado**: ligar o detector só em ≲ 15–40 % do tempo (um ambiente de escritório é maioria silêncio) deixa o stand-by em **~1–2 % de um núcleo**. Com um dia de áudio contínuo, o detector sempre ligado gastaria ~3 550 CPU-s (~1 h de CPU/dia); com gate de energia a 15 % aberto, ~830 s (~14 min/dia). Os números dependem do ambiente.

## 5. Desenho de stand-by recomendado (proposta, não medida de ponta a ponta)

1. **Captura** 16 kHz mono em buffer circular (≥ 1 s). Sem gravar em disco.
2. **Estágio 0 — gate de energia** (≈0,4 % de núcleo em silêncio): piso de ruído adaptativo, abre com atividade, pré-roll 400 ms, hangover 600 ms. Silero **não** vale como gate sempre ligado (custa metade do detector). Pode entrar como segundo gate só enquanto o gate de energia está aberto, se a taxa de aberturas por barulho for alta (**não medido**).
3. **Estágio 1 — KWS sherpa GigaSpeech int8** com variantes en + pt-BR ("tchi"), `threshold 0,3`, `boost 1,0`, só com o gate aberto. Custo ~148 CPU-s/h quando aberto, 6 MB, ~450 ms de startup (carregar na primeira ativação ou no boot, não a cada abertura). **Rodar em worker/utilityProcess** (como o voice-engine) para não bloquear o main. O spotter do sherpa é síncrono e o **jitter não foi medido**.
4. **Estágio 2 — verificação** do trecho (pré-roll + ~1,5 s) pelo STT local que o app já tem (Parakeet/Whisper), antes de acordar a UI. Isso é o que resolve "orbital/órbita/or bit" (62–67 % de disparo no estágio 1). **Não foi implementado nem medido aqui** (a taxa de rejeição é desconhecida). Alternativa barata: aceitar só "Ei Orbit"/"Hey Orbit" (a taxa por frase pt mostrou "Ei Orbit" 74 % vs "Orbit" 39 %).
5. **Acordado**: STT em streaming + Silero/Smart Turn (que o app já usa), **timeout de inatividade** (sugestão: 6–8 s sem fala volta ao stand-by) e feedback visível/sonoro ao acordar.
6. **Segurança e privacidade** (não testado): indicador de microfone ligado, consentimento explícito, sensibilidade ajustável pelo usuário (thresholds 0,25 / 0,3 / 0,4 como presets) e contador **local** de ativações por hora, para detectar um limiar mal calibrado.

## 6. O que ainda precisa ser testado com vozes e microfones reais

Tudo abaixo é **desconhecido** hoje:

- Taxa de detecção e de falsos aceites com **pessoas** reais: pt-BR de várias regiões (o "r" de coda, o "tchi" final), inglês de brasileiros, crianças, voz baixa/cochichada.
- **Microfone real do notebook**: resposta em frequência, AGC/supressão de ruído do macOS, microfones Bluetooth (8/16 kHz), distância de 0,5 m a 3 m.
- **Falsos aceites em horas reais** de conversa, TV, podcast, música com letra, chamadas de vídeo. As 5,5 h daqui são leitura sintética de documentação técnica e de UI.
- Verificação por STT (estágio 2): taxa de rejeição de "orbital/órbita" e de "or bit" vs custo.
- Gate de energia em ambiente real: fração do tempo aberto, aberturas por barulho transitório.
- Consumo de **energia/bateria** (`powermetrics` ou Activity Monitor ao longo de horas), jitter do addon síncrono, vazamento de memória em dias de execução (os testes duram minutos).
- Windows e Linux; int8 vs fp32; modelo zh-en com chunk 8 (latência e acurácia).
- **Resolver as licenças** dos pesos: termos de dados do GigaSpeech, licença do modelo zh-en, e dos arquivos de features do openWakeWord.
- Um treino melhor do openWakeWord (muito mais negativos, incluindo ruído de sala, fala real) só se a licença das features for resolvida.

Um teste curto com microfone real pode ser feito pelo usuário com `scripts/live-mic-check.ts`. Ele vem **desabilitado** (exige `ORBIT_WAKEWORD_LIVE_MIC=yes` e `--yes`), não abre o microfone sozinho (lê PCM da entrada padrão) e **não foi executado**. Protocolo sugerido no cabeçalho do arquivo.

## 7. Limitações desta PoC

- Voz sintética de ponta a ponta. A única voz pt-BR do `say` é a Luciana. As vozes Supertonic pt e `say` pt-PT/es **não** são prova de comportamento de brasileiros reais.
- As variantes fonéticas "tchi" foram ajustadas nas mesmas vozes avaliadas (ganho in-sample no pt Supertonic).
- Os limiares foram escolhidos varrendo conjuntos que se sobrepõem aos de avaliação (positivos/negativos em `say`) e depois confirmados nos conjuntos completos. O ajuste não está isolado de forma estrita. Os intervalos de confiança mostram a incerteza.
- O texto dos negativos é restrito e repetido entre vozes.
- Quase-acertos e "Orbit em frase" são poucas frases por tipo (n pequeno).
- O head do openWakeWord vê as mesmas frases-alvo no treino e no teste (vozes diferentes). A comparação com o sherpa não é equilibrada em favor do sherpa.
- O CPU foi medido em uma thread de Node com áudio sintético em tempo real e com pacing por `setTimeout`; no app, o custo real depende do caminho de áudio do Electron.
