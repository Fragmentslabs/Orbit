import type { BrowserWindow } from 'electron'
import type { ToolSet } from 'ai'
import type { SendMessageInput } from '@shared/chat'
import { getMcpTools } from '../mcp'
import { createArtifactTools } from './artifact'
import { profileTools, resolveProfile, restrictTools } from '../profiles'
import { withArtifactTracking } from '../artifacts/tracking'
import { createFragmentTools } from './fragment'
import { createDocumentTools, createPdfViewTool } from './documents'
import { createSheetQueryTool } from './sheet'
import { createDocumentAuthoringTools } from './document'
import { createDocxEditTools } from './docx'
import { createImageTools, type ImageToolHooks } from './image'
import { createImageGenTools } from './image-gen'
import { hasInstalledImageGenerator } from '../image-gen'
import { createVoiceGenTools } from './voice-gen'
import { speechToolsAvailable } from '../voice-gen/tool-state'
import { createPdfOpsTools } from './pdf'
import { createSvgTools } from './svg'
import { createBrowserLinksTool, createBrowserOpenTool } from './browser'
import { createBrowserScriptTools } from './browser-script'
import { createBrowserRecordTools } from './browser-record'
import { createPipelineTools } from './pipeline'
import { createRoutinesTool } from './routines'
import { createRunScriptTool } from './routine-scripts'
import { createWorktreeTools } from './worktrees'
import { createSessionTools } from './sessions'
import { createChatSearchTools } from './chat-search'
import { createSubchatTools, withSpecialistOffer } from './subchats'
import { createUsageTools } from './usage'
import type { ToolContext } from './context'
import {
  createEditTool,
  createGlobTool,
  createGrepTool,
  createListTool,
  createReadTool,
  createWriteTool,
} from './files'
import { createCodeTools } from './code'
import { createAgentTool } from './create-agent'
import { createSkillTool } from './create-skill'
import { createSkillReadTool } from './skill-read'
import { createSkillSearchTool } from './skill-search'
import { createUserNameTool } from './user-name'
import { createMcpTools } from './mcp'
import { createChatMemoryTools, createCodeMemoryTools, createGraphTool } from './memory'
import { createSubagentTool } from './orchestration'
import { createPanelBrowserTools } from './panel-browser'
import { createQuestionTool } from './question'
import { createBackgroundTools } from './background'
import { createBackgroundRunTools } from './background-run'
import { mayAutoBackground, withAutoBackground } from './auto-background'
import { createBashTool } from './shell'
import { createTodoTool } from './todo'
import { createSessionContextTool } from './session-context'
import { createVerifyChangesTool } from './verify-changes'
import { createRunToolsTool } from './run-tools'
import { createDescribeImageTool } from './describe-image'
import { createWebFetchTool, createWebSearchTool } from './web'
import { agentMayControlComputer, agentMayUseBrowser, getAppSettings } from '../app-settings'
import { isComputerAvailable, markOverlaySession } from '../computer'
import { createComputerTools } from './computer'
import { createComputerTaskTool } from './computer-task'
import { createEndCallTool, createOverlayTools } from './overlay'
import { createAudioGenerateTool, createSfxGenerateTool } from './audio'
import { createMediaTools } from './media-compress'
import { createVideoTools } from './video'
import { createYtdlpTools } from './ytdlp'
import { createMotionTools } from './motion'
import { createDesignTools } from './design'
import { createSlidesTools } from './slides'
import { createPieceExportTool } from './piece-export'
import { createHookTools } from './hooks'
import { attachPostToolHooks } from '../hooks/run'
import { hasOrchestrator } from '../orchestration/questions'
import { mailboxOf } from '../orchestration/mailbox'
import { createTeammateTool } from './teammates'
import { createPanelTools } from './panel'
import { createGalleryShowImageTool, createImageSearchTools } from './image-search'
import { createShowAudioTool } from './show-audio'
import { createVideoSearchTools } from './video-search'
import { createWebImageTools } from './web-images'
import { createFontTools } from './fonts'
import { resolveFfmpeg } from '../video/ffmpeg'

export { destroyBrowserWindow } from './browser'
export type { ToolContext, TurnSnapshot } from './context'
export type { ImageToolHooks } from './image'

/**
 * Assembles the tool set according to the mode, following opencode's agent
 * logic: "plan" only allows reading; "build" (code) has full
 * access; in the chat each toggle strictly controls its own capability —
 * Search enables web, Browser enables the native browser.
 *
 * `imageHooks` ties image_delete to the live state of the response in progress
 * (chat-engine) — without it the tool still exists but refuses to delete anything.
 */
export function buildToolSet(
  input: SendMessageInput,
  ctx: ToolContext | null,
  imageHooks?: ImageToolHooks,
  /** Vision of the turn's model — in the chat there is no ctx to load it from */
  modelVision?: boolean,
  /** Turn window: the subchat needs it to fire its own turn.
   *  Absent in ephemeral workers — there the tool is not registered. */
  win?: BrowserWindow,
): ToolSet {
  // A craft profile gets the tools of its craft and nothing else. An agent the person made has
  // no craft tools: it falls through to the usual set and is narrowed at the end.
  const profile = input.options.profile ? resolveProfile(input.options.profile) : null
  const craftTools = input.options.profile ? profileTools(input.options.profile, input, modelVision) : null
  if (craftTools) {
    // A craft that works on a project (design) also reads it — read-only, only with a working folder.
    if (ctx && profile?.projectTools) Object.assign(craftTools, profile.projectTools(ctx, input))
    return withArtifactTracking(restrictTools(craftTools, profile!), input)
  }
  const tools: ToolSet = {}
  // Computer control: two switches (Preferences + conversation mode),
  // main session only and only where there is a driver. When off, the tools do not
  // even exist — the prompt explains to the agent how to turn it on.
  if (agentMayControlComputer(input, isComputerAvailable())) {
    Object.assign(
      tools,
      createComputerTools({
        sessionId: input.sessionId,
        modelVision: modelVision ?? ctx?.modelVision !== false,
        visionModel: input.visionModel,
        conversation: { providerId: input.providerId, modelId: input.modelId },
      }),
    )
    // Subagent: the multi-action loop runs with a short context (and the
    // Preferences → Computer model, if any), not on every step here.
    tools.computer_task = createComputerTaskTool(input, ctx?.abort)
  }
  // Skills: the prompt carries an index (descriptions of the natives, a summary or the
  // name of the user's); the full content comes on demand (skill_read) and the search by
  // topic is skill_search. A worker's use is counted for its PARENT conversation —
  // otherwise a turn with 3 workers would count as 3 conversations.
  tools.skill_read = createSkillReadTool({
    directory: ctx?.directory,
    sessionId: input.parentSessionId ?? input.sessionId,
    mode: input.mode,
  })
  tools.skill_search = createSkillSearchTool({ directory: ctx?.directory })
  // Identity: the name the person said, in the SAME Preferences field. Automatic
  // detection covers "my name is X"; this tool covers the rest —
  // "I am Rafael", a correction, and the request to forget the name. Workers
  // stay out: whoever talks to the person is the main session.
  if (input.orchestrationRole !== 'worker') tools.set_user_name = createUserNameTool()
  // Audio: "Text to speech" enables generation here; reading (speech to text) is the
  // `transcribe` tool, which lives with the media tools and also only exists with
  // the switch on — when off, the prompt explains to the agent how to enable it.
  const voice = getAppSettings().voice
  const addAudioTools = (scope: ToolContext | null) => {
    if (voice.tts.enabled) tools.audio_generate = createAudioGenerateTool(input.sessionId, scope)
    // Sound effects are synthesised locally: no model, no switch.
    tools.sfx_generate = createSfxGenerateTool(input.sessionId, scope)
  }
  // Overlay (⇧⌘space): the question is about what is on the SCREEN. Without these two
  // tools the agent would answer in the dark and ask the person to paste the text.
  // Only overlays expose them — in the normal chat the cost of one image per turn is not
  // justified. `end_call` holds in any spoken conversation.
  if (input.options.overlay) {
    // When driven from the shortcut, the status is shown by the panel itself (see session.ts).
    markOverlaySession(input.sessionId)
    Object.assign(
      tools,
      createOverlayTools({
        // With no declared vision, the safe answer is NOT to attach an image: a
        // text-only model with a screenshot attached breaks or makes things up.
        modelVision: modelVision ?? ctx?.modelVision ?? false,
        visionModel: input.visionModel,
        sessionId: input.sessionId,
      }),
    )
  }
  if (input.options.overlay || input.options.voiceCall) tools.end_call = createEndCallTool()
  // Golden rule: workers may use subagents, but NEVER orchestrate (no infinite recursion).
  // If orchestrate is active (this worker is an orchestrator), delegation is blocked.
  const allowDelegation = input.options.subagents === true && !input.options.orchestrate
  // Brain: memory tools — workers stay out too
  const allowBrain = input.options.brain === true && input.orchestrationRole !== 'worker'
  // question: main session always; workers when the parent is not in "full" (in "ask"
  // the question goes up to the user; in "approve" it is auto-answered) — and an
  // orchestra worker always, since its orchestrator answers first (orchestration/questions.ts)
  const allowQuestion =
    input.orchestrationRole !== 'worker' ||
    (input.options.permissionMode ?? 'ask') !== 'full' ||
    // An orchestra worker in full mode asks its orchestrator, which answers everything.
    hasOrchestrator(input.parentSessionId)

  // Routines: the agent schedules from the chat. The "create" action only
  // PROPOSES — the conversation card is what creates it; the other actions are
  // immediate. Kept out of workers (scheduling is for whoever talks to the
  // person) and out of plan mode (it writes the proposal to disk).
  if (input.orchestrationRole !== 'worker' && !input.options.plan) {
    tools.routines_manage = createRoutinesTool(input)
  }

  // The scripts of the routine this execution belongs to (set by the scheduler).
  if (input.routineContext && input.routineContext.scripts.length > 0) {
    tools.run_script = createRunScriptTool(input.routineContext)
  }

  if (input.mode === 'chat') {
    // Chat mode: the built-in tools only enter when a toggle is active, and
    // each toggle exposes only its own. MCP servers are the exception:
    // they exist whenever there is a server on, sliced by this
    // conversation's choice (`toolsServers`; absent = all).
    // "Web" is ONE toggle in the chat: the UI sets research and browser together, and
    // either flag (an old conversation, a routine, a sub-agent) opens the whole set.
    // The agent chooses by cost: websearch/webfetch first, the browser for pages that
    // need JavaScript and for pictures.
    if (input.options.research || input.options.browser) {
      tools.websearch = createWebSearchTool()
      tools.webfetch = createWebFetchTool()
      // In the chat `ctx` is null by construction: the turn's vision comes from the
      // `modelVision` parameter (that is why it exists — see the comment above).
      Object.assign(tools, createImageSearchTools({ sessionId: input.sessionId, modelVision: modelVision !== false }))
      Object.assign(tools, createVideoSearchTools({ sessionId: input.sessionId, modelVision: modelVision !== false }))
      Object.assign(tools, createWebImageTools({ sessionId: input.sessionId, modelVision: modelVision !== false }))
      tools.browser_open = createBrowserOpenTool(input.sessionId)
      tools.browser_links = createBrowserLinksTool(input.sessionId)
    }
    // HTML artifacts: in the chat the agent has no write/bash — it is the only way
    // for it to deliver something renderable. It is not a toggle (it exposes no new
    // capability: it does not read, does not write to the project, does not access the network on the
    // agent's behalf) and workers stay out, because whoever answers the user is the
    // main session.
    if (input.orchestrationRole !== 'worker') {
      Object.assign(tools, createArtifactTools(input.sessionId))
      // Fragments: live screens in the side panel that the agent keeps editing.
      Object.assign(tools, createFragmentTools(input.sessionId))
      // What is open in the side tab right now — it lets the agent answer
      // "this"/"here" without the user re-attaching. Read-only, no permission.
      Object.assign(tools, createPanelTools(input.sessionId))
      // Showing an app image in the response: in the chat image markdown is
      // blocked, and this is the only path.
      Object.assign(tools, createGalleryShowImageTool())
      // Showing an audio in the response (an aud_… already in the gallery).
      Object.assign(tools, createShowAudioTool(null))
    }
    // Attached documents: the equivalent of read/grep for the chat, which has
    // neither of them. Always available — when there is no attachment, doc_list
    // answers that there is none, and that is exactly what keeps the agent from
    // hallucinating about a document it did not read.
    Object.assign(tools, createDocumentTools(input.sessionId))
    // Viewing a PDF page: in the chat the source is always an attachment.
    tools.pdf_view_page = createPdfViewTool(input.sessionId, null, modelVision !== false)
    // Spreadsheet query: in the chat the source is always an attachment (there is no working
    // folder), which is why ctx goes in as null.
    tools.sheet_query = createSheetQueryTool(input.sessionId, null)
    // Deliverable documents (PDF/DOCX). In the chat the scope is the sidebar
    // folder, when there is one — there is no working directory here.
    if (input.orchestrationRole !== 'worker') {
      Object.assign(
        tools,
        createDocumentAuthoringTools({ sessionId: input.sessionId }),
      )
      // Editing an attached .docx: the copy stays in Orbit, the original is not touched.
      Object.assign(tools, createDocxEditTools({ sessionId: input.sessionId }, null))
      Object.assign(tools, createPdfOpsTools({ sessionId: input.sessionId }, null))
      // Editing an image by pixel processing (resize, compress,
      // adjust tone, remove the background). In the chat the source is always the gallery — every
      // image attachment is registered there —, which is why ctx goes in as null.
      Object.assign(tools, createImageTools({ sessionId: input.sessionId }, null, imageHooks))
      // Drawing and redrawing with the models downloaded for the Images tab: only while one is
      // installed, so the chat never offers what it could not do. This block is the main
      // session's: it decides what is worth the minutes of a local model.
      if (hasInstalledImageGenerator()) {
        Object.assign(tools, createImageGenTools({ sessionId: input.sessionId }, imageHooks))
      }
      // Speaking with the Lab's Voice section: only while it is on and a model is installed.
      // Cloning is never a tool; the user does it in the Lab, with their consent.
      if (speechToolsAvailable()) {
        Object.assign(tools, createVoiceGenTools({ sessionId: input.sessionId }))
      }
      // SVG and image are separate tools because their nature is different: one
      // reprocesses pixels, the other rewrites text.
      Object.assign(tools, createSvgTools({ sessionId: input.sessionId }, null))
      // In the chat the audio always comes from an attachment (there is no working folder).
      addAudioTools(null)
      // Compressing video/audio (fit under a byte ceiling, convert, extract the
      // audio). In the chat the source is always an attachment and the result goes into the
      // gallery — the image stays in image_edit, which measures itself. Without
      // ffmpeg the tool does not even exist (and the prompt does not announce it).
      if (resolveFfmpeg()) {
        Object.assign(tools, createMediaTools({ sessionId: input.sessionId, canShow: true }, null))
      }
      // Media by link (yt-dlp): download video/audio, read the transcript and, with
      // it, summarize. In the chat the file lives in Orbit's storage and goes into the
      // gallery. Without the binary installed the set does not vanish: ytdlp_install is
      // the door, and the other tools answer what to install.
      Object.assign(
        tools,
        createYtdlpTools({ sessionId: input.sessionId, canShow: true, language: input.language }, null),
      )
      // Orbit pieces (motion, design, slides): the SAME tools as code
      // mode — the piece lives in the app's storage, is addressed by name and
      // every write goes through the turn's journal. With no working folder, the
      // material comes in only through attachments, and video editing (EDL) comes along with
      // motion, reading the attachments by reference. Render only exists with the app's
      // ffmpeg.
      Object.assign(
        tools,
        createMotionTools({
          sessionId: input.sessionId,
          modelVision: modelVision !== false,
          canRender: resolveFfmpeg() !== null,
          language: input.language,
          sttEnabled: voice.stt.enabled,
        }),
      )
      Object.assign(tools, createDesignTools({ sessionId: input.sessionId }))
      Object.assign(tools, createSlidesTools({ sessionId: input.sessionId }))
      // External fonts (Orbit's library): installing does not ask permission nor
      // write to the project — the orbit-font:// scheme delivers the file to the
      // artboard and to the composition. No toggle: it exposes nothing the app does not already
      // do when rendering a font.
      Object.assign(tools, createFontTools())
    }
    if (allowBrain) Object.assign(tools, createChatMemoryTools(input))
    // Pipeline: turn what was discussed in the chat into a pipeline/task on a
    // board. Always available (not a toggle): the pipeline is another way of
    // working, not a mode of the conversation — the chat only pushes work there.
    // Workers stay out: the main session decides what becomes a task.
    if (input.orchestrationRole !== 'worker') {
      Object.assign(tools, createPipelineTools(input.sessionId, input))
      // Chat maintenance (list by inactivity, archive, delete): the basis of the
      // cleanup routines. Out of the workers for the same reason as the pipeline —
      // the main session decides what leaves the sidebar.
      Object.assign(tools, createSessionTools())
      // Past conversations: search by what was said, then read the surroundings.
      Object.assign(tools, createChatSearchTools(input))
      // Subchats: a new conversation, attached to this one, for what does not belong to this
      // context (or when a new context is worth more than another compaction).
      // Out of the workers — whoever decides to open a conversation is whoever talks to the person.
      if (win) Object.assign(tools, createSubchatTools(input, win))
      // Hours/cost report: the same math as the usage screen, so the agent can
      // answer "how many hours on project X" without guessing. Out of the workers
      // because whoever writes the report is the session that talks to the user.
      Object.assign(tools, createUsageTools())
    }
    if (allowDelegation) tools.subagent = createSubagentTool(input, ctx)
    // Vision mode: seeing the attached images is the agent's decision — the
    // describe_image tool describes on demand (with the context it passes).
    if (input.visionModel) tools.describe_image = createDescribeImageTool(input)
    // MCP servers: they are not a toggle — the tools always exist, sliced
    // by this conversation's choice (absent = all the ones on in the app).
    Object.assign(
      tools,
      getMcpTools({
        sessionId: input.sessionId,
        canShow: input.orchestrationRole !== 'worker',
        canDescribe: Boolean(input.visionModel),
        only: input.options.toolsServers,
      }),
    )
    // Explicit /create-skill flow: enables only the propose-skill tool
    if (input.orchestrationRole !== 'worker' && input.text.trimStart().startsWith('/create-skill')) {
      tools.create_skill = createSkillTool(input.language)
    }
    // MCP connections: propose a new connection, fix an existing one and read
    // the state. They only propose — the card in the conversation applies it —,
    // so they are not a toggle: they hold in any conversation, like the
    // pipeline and the chats.
    if (input.orchestrationRole !== 'worker') {
      tools.create_agent = createAgentTool()
      Object.assign(tools, createMcpTools())
      // Hooks: "every time you X, do Y". Creating one always goes through the card
      // (see permission/rules.ts) — global only here, there is no folder to scope to.
      Object.assign(tools, createHookTools(null))
    }
    // Same wrapping as the code-mode return below: the specialist offer and the artifact
    // tracking apply to a chat too (they were missing here), and a profile only narrows.
    if (profile) restrictTools(tools, profile)
    return attachPostToolHooks(withArtifactTracking(withSpecialistOffer(tools, input, win), input), { sessionId: input.sessionId, directory: null })
  }

  // Code mode: MCP available (configured servers) + skill flow, with the
  // conversation's slice (`toolsServers`; absent = all, which is also what
  // callers that do not go through the composer get: mobile, routines,
  // pipeline).
  // The images a server returns go to this chat's gallery; the
  // result tells the model how to show or look at them — that is why MCP
  // needs to know whether show_image and describe_image exist in this turn (the
  // conditions mirror the ones further below).
  Object.assign(
    tools,
    getMcpTools({
      sessionId: input.sessionId,
      canShow: ctx !== null && input.orchestrationRole !== 'worker',
      canDescribe: Boolean(input.visionModel),
      only: input.options.toolsServers,
    }),
  )
  // A worker has the same tools as a normal chat to DO the work (artifacts, fragments,
  // documents, images, pieces, browser scripts...). What it does not get is what needs a person
  // or changes state that belongs to the whole conversation: proposals that only a card
  // applies, scheduling, the sidebar, the chat's folder, the user's identity and persistent
  // settings. Those are listed below, each with the reason.
  if (input.orchestrationRole !== 'worker') {
    tools.create_skill = createSkillTool(input.language)
    tools.create_agent = createAgentTool()
    // MCP connections: propose a new connection, fix an existing one and read the
    // state. They only propose — what applies it is the card in the conversation.
    Object.assign(tools, createMcpTools())
  }
  // Artifacts in code mode too: an analysis report, an architecture
  // diagram, a comparison — things the user wants to SEE and that should not
  // become a loose file in their repository.
  Object.assign(tools, createArtifactTools(input.sessionId))
  Object.assign(tools, createFragmentTools(input.sessionId))
  // What is open in the panel (the read_open_panel tool) — holds in both modes.
  Object.assign(tools, createPanelTools(input.sessionId))
  // Attached documents in code mode too: `read`/`grep` reach the
  // repository, not what the user dragged into the conversation. Without this, the
  // opening excerpt of the attachment would point to a nonexistent tool.
  Object.assign(tools, createDocumentTools(input.sessionId))
  tools.pdf_view_page = createPdfViewTool(input.sessionId, ctx, ctx?.modelVision !== false)
  // In code mode the query reaches both sources: a spreadsheet from the repository
  // (filePath, via ctx) and a spreadsheet attached to the conversation (docId).
  tools.sheet_query = createSheetQueryTool(input.sessionId, ctx)
  // In code mode the scope is the REPOSITORY: list_documents finds again what was
  // produced over the same working folder in any earlier conversation,
  // not just in this session.
  Object.assign(
    tools,
    createDocumentAuthoringTools({ sessionId: input.sessionId, directory: input.directory }),
  )
  Object.assign(
    tools,
    createDocxEditTools({ sessionId: input.sessionId, directory: input.directory }, ctx),
  )
  Object.assign(
    tools,
    createPdfOpsTools({ sessionId: input.sessionId, directory: input.directory }, ctx),
  )
  // In code mode the image can also come from the working folder (a project
  // asset), so here ctx goes in — and with it savePath, to write the
  // edited version back into the repository when the user asks.
  Object.assign(
    tools,
    createImageTools({ sessionId: input.sessionId, directory: input.directory }, ctx, imageHooks),
  )
  Object.assign(
    tools,
    createSvgTools({ sessionId: input.sessionId, directory: input.directory }, ctx),
  )
  // In code mode the audio can also be a file from the folder (and the generated one can
  // be written there).
  addAudioTools(ctx)

  if (input.options.research) {
    tools.websearch = createWebSearchTool()
    tools.webfetch = createWebFetchTool()
    Object.assign(tools, createImageSearchTools({ sessionId: input.sessionId, modelVision: ctx?.modelVision !== false }))
    Object.assign(tools, createVideoSearchTools({ sessionId: input.sessionId, modelVision: ctx?.modelVision !== false }))
    Object.assign(tools, createWebImageTools({ sessionId: input.sessionId, modelVision: ctx?.modelVision !== false }))
  }
  if (ctx) {
    tools.read = createReadTool(ctx)
    tools.ls = createListTool(ctx)
    tools.glob = createGlobTool(ctx)
    tools.grep = createGrepTool(ctx)
    // Symbol index: finds the right excerpt (file:line + code + who
    // uses it) in one call, instead of the grep → read → read round.
    Object.assign(tools, createCodeTools(ctx))
    tools.todowrite = createTodoTool()
    // Reading the turn state: verify_changes checks what was written;
    // session_context brings metadata of recent turns. Both are reads
    // (fine in plan) and get no extra guidance in the prompt — the model
    // decides when to call them.
    tools.verify_changes = createVerifyChangesTool(ctx)
    tools.session_context = createSessionContextTool(ctx)
    if (!input.options.plan) {
      tools.write = createWriteTool(ctx)
      tools.edit = createEditTool(ctx)
      tools.bash = createBashTool(ctx)
      Object.assign(tools, createBackgroundTools(ctx))
    }
  }
  // Video editing (EDL): needs a folder (the outputs go to edit/ next to
  // the material) and the ffmpeg that comes with the app. Workers get in, but do not
  // show a player: whoever talks to the user is the main session.
  if (ctx && resolveFfmpeg()) {
    Object.assign(
      tools,
      createVideoTools(ctx, {
        sessionId: input.sessionId,
        canShow: input.orchestrationRole !== 'worker',
        readOnly: Boolean(input.options.plan),
        language: input.language,
        // With "Speech to text" off the engine does not transcribe: the tool does not even appear
        // and the prompt (AUDIO_TRANSCRIBE_OFF) says where to turn it on.
        sttEnabled: voice.stt.enabled,
      }),
    )
    // Media compression: uses the same ffmpeg and the same material as video, but
    // it is another task — it fits in plan, because it writes a NEW file in media/
    // and never touches the source.
    Object.assign(
      tools,
      createMediaTools({ sessionId: input.sessionId, canShow: input.orchestrationRole !== 'worker' }, ctx),
    )
  }
  // Media by link (yt-dlp): depends on a folder, not on ffmpeg — the audio and the
  // subtitles work without it, and the video merge uses the app's ffmpeg when
  // it exists. It stays out of the block above so it does not vanish on a system without ffmpeg.
  if (ctx) {
    Object.assign(
      tools,
      createYtdlpTools(
        { sessionId: input.sessionId, canShow: input.orchestrationRole !== 'worker', language: input.language },
        ctx,
      ),
    )
  }
  // Orbit pieces (motion, design, slides): the SAME tools as the chat. The piece
  // lives in the app's storage, not in the repository — the project comes in as a
  // SOURCE of material (the *_asset ones with `path`) and as a destination only when the
  // user asks (piece_export, motion_render with `output`). That way every
  // write goes through the turn's journal and the message's revert undoes it.
  if (ctx) {
    const plan = Boolean(input.options.plan)
    const isWorker = input.orchestrationRole === 'worker'
    // Motion also gets into the workers — the skill says to make each animation in a
    // sub-agent in parallel —, but without opening a tab: the panel belongs to the main
    // session, which shows the piece by the id the worker returns.
    Object.assign(
      tools,
      createMotionTools({
        sessionId: input.sessionId,
        project: ctx,
        modelVision: ctx.modelVision !== false,
        canRender: resolveFfmpeg() !== null,
        canShow: !isWorker,
        readOnly: plan,
        language: input.language,
        sttEnabled: voice.stt.enabled,
      }),
    )
    // Design also gets into the workers, the same way motion does: asked for several canvases,
    // a worker used to find no design tool and wrote loose HTML files into the repository —
    // outside the Design tab, the gallery and the message's revert. Here it writes the canvas
    // in Orbit's storage without opening a tab, and reports the id for the main session.
    // Fonts come with it: an artboard that picks a typeface needs font_search/font_use.
    Object.assign(
      tools,
      createDesignTools({ sessionId: input.sessionId, project: ctx, readOnly: plan, canShow: !isWorker }),
    )
    // Slides and the export into the repository too: a worker writes the deck without opening a tab.
    Object.assign(
      tools,
      createSlidesTools({ sessionId: input.sessionId, project: ctx, readOnly: plan, canShow: !isWorker }),
    )
    if (!plan) tools.piece_export = createPieceExportTool(ctx, { sessionId: input.sessionId })
    Object.assign(tools, createFontTools())
  }

  // Right panel browser: testing web apps + documentation mode. The panel_* tools drive the ONE
  // visible browser of the panel, so a worker does not get them — parallel workers would fight
  // over it. Everything that runs in a hidden window (scripts, recording) it does get. With the
  // browser tools off in Preferences, only when the request came from the full-screen browser
  // itself (see agentMayUseBrowser).
  if (ctx) {
    const isWorker = input.orchestrationRole === 'worker'
    // show_audio is not part of the browser: an audio file of the project plays in the
    // reply regardless of the panel tools.
    Object.assign(tools, createShowAudioTool(ctx))
    const panelTools = createPanelBrowserTools(ctx)
    if (agentMayUseBrowser(input)) {
      if (!isWorker) Object.assign(tools, panelTools)
      // Batch automation: runs in a hidden window, without competing for the panel.
      Object.assign(tools, createBrowserScriptTools(ctx))
      // Recording a script to video (same hidden window, capture via CDP).
      // It does not ask permission and does not open a window — but it should only be called when
      // the user asks for a recording (see the tool's description).
      Object.assign(tools, createBrowserRecordTools(ctx))
      tools.show_image = panelTools.show_image
    } else {
      // show_image also shows images from the project and the gallery — that is not
      // using the browser, so it stays.
      tools.show_image = panelTools.show_image
    }
  }
  if (allowBrain && ctx) {
    Object.assign(tools, createCodeMemoryTools(input, ctx))
    tools.memory_graph = createGraphTool(input, ctx)
  }
  // Past conversations and the usage report only READ: a worker has them like any chat.
  Object.assign(tools, createChatSearchTools(input))
  Object.assign(tools, createUsageTools())
  // What stays with the session that talks to the person: the pipeline, the sidebar (archive,
  // delete), subchats, hooks and the chat's folder — they act on the conversation, not on the task.
  if (input.orchestrationRole !== 'worker') {
    Object.assign(tools, createPipelineTools(input.sessionId, input))
    // Chat maintenance (list by inactivity, archive, delete): the basis of the
    // cleanup routines. Out of the workers for the same reason as the pipeline —
    // the main session decides what leaves the sidebar.
    Object.assign(tools, createSessionTools())
    // Subchats: a new conversation, attached to this one, for what does not belong to this
    // context (or when a new context is worth more than another compaction).
    // Out of the workers — whoever decides to open a conversation is whoever talks to the person.
    if (win) Object.assign(tools, createSubchatTools(input, win))
    // Hooks: never in plan, where nothing should be set to run later on its own.
    if (!input.options.plan) Object.assign(tools, createHookTools(ctx?.directory ?? null))
    // Worktrees: switching the chat's folder is the main session's decision — a
    // worker changing the folder of whoever called it would derail the conversation.
    if (ctx) Object.assign(tools, createWorktreeTools(ctx))
  }
  if (allowQuestion) tools.question = createQuestionTool(input, ctx?.abort)
  // Background tasks: any shell command or tool call can run outside the turn (see background/).
  if (mayAutoBackground(input)) Object.assign(tools, createBackgroundRunTools(input, ctx))
  // A worker of an orchestra plan can leave a short note for another worker of the same plan.
  if (input.orchestrationRole === 'worker' && mailboxOf(input.sessionId)) tools.message_teammate = createTeammateTool(input.sessionId)
  if (allowDelegation) tools.subagent = createSubagentTool(input, ctx)
  // Vision mode: seeing the attached images is the agent's decision — the
  // describe_image tool describes on demand (with the context it passes).
  if (input.visionModel) tools.describe_image = createDescribeImageTool(input)
  // Programmatic Tool Calling: one script instead of N round trips. It goes LAST
  // because it reads the assembled set (the script's API) on every run. Code mode
  // only, and never in plan: the sandbox is hermetic, but a script that reached the
  // host realm would still write around a read-only turn. Workers have it too: several
  // reads in one script is exactly what keeps a short-context loop short.
  if (ctx && !input.options.plan) {
    tools.run_tools = createRunToolsTool({ input, ctx, tools: () => tools })
  }
  // A profile only narrows: removed in place, so run_tools (which reads this set lazily) cannot
  // reach what was taken away.
  if (profile) restrictTools(tools, profile)

  // Last: the user's post_tool_call hooks wrap every tool assembled above, run_tools included.
  // And outermost: a call that outlives the time limit moves to the background (see auto-background.ts).
  return withAutoBackground(
    attachPostToolHooks(withArtifactTracking(withSpecialistOffer(tools, input, win), input), { sessionId: input.sessionId, directory: ctx?.directory ?? null }),
    input,
  )
}
