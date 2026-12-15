import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Mic, Square, Upload } from "lucide-react"
import type { VoiceConsent } from "@shared/voice-gen"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { blobToBase64, extensionOf } from "@/src/lib/voice-file"
import { speechApi, speechErrorMessage } from "@/src/lib/speech-ipc"
import { useVoiceStore } from "@/src/stores/voice-store"

/**
 * Registers a cloned voice: a recording (a file, or the microphone), its exact transcript and the
 * person's declaration. The declaration is mandatory and is stored with the voice. The chat agent
 * has no way to open this dialog or to clone: it is the only door.
 */
export function CloneVoiceDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const load = useVoiceStore((s) => s.load)
  const [limit, setLimit] = useState(15)
  const [name, setName] = useState("")
  const [transcript, setTranscript] = useState("")
  const [basis, setBasis] = useState<VoiceConsent["basis"]>("self")
  const [agreed, setAgreed] = useState(false)
  const [audio, setAudio] = useState<{ blob: Blob; label: string; extension: string } | null>(null)
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) void speechApi.referenceLimit().then(setLimit, () => undefined)
  }, [open])

  const reset = () => {
    setName("")
    setTranscript("")
    setBasis("self")
    setAgreed(false)
    setAudio(null)
    setError(null)
  }

  const toggleRecording = async () => {
    setError(null)
    if (recording) {
      recorder.current?.stop()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks: Blob[] = []
      const media = new MediaRecorder(stream)
      media.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
      media.onstop = () => {
        stream.getTracks().forEach((track) => track.stop())
        setRecording(false)
        setAudio({ blob: new Blob(chunks, { type: media.mimeType }), label: t("voiceLab.clone.recorded"), extension: extensionOf({ type: media.mimeType }) })
      }
      recorder.current = media
      media.start()
      setRecording(true)
    } catch {
      setError(t("voiceLab.clone.errors.mic"))
    }
  }

  const save = async () => {
    setError(null)
    if (!name.trim()) return setError(t("voiceLab.clone.errors.needName"))
    if (!audio) return setError(t("voiceLab.clone.errors.needFile"))
    if (!transcript.trim()) return setError(t("voiceLab.clone.errors.needTranscript"))
    if (!agreed) return setError(t("voiceLab.clone.errors.needConsent"))
    setBusy(true)
    try {
      await speechApi.clone({
        name,
        audioBase64: await blobToBase64(audio.blob),
        extension: audio.extension,
        transcript,
        consent: {
          basis,
          // The exact words the person confirmed, in the language they saw, kept with the voice.
          statement: `${t(basis === "self" ? "voiceLab.clone.basisSelf" : "voiceLab.clone.basisAuthorized")} — ${t("voiceLab.clone.consent")}`,
          accepted: true,
        },
      })
      await load()
      reset()
      onOpenChange(false)
    } catch (err) {
      setError(speechErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!recording) onOpenChange(next) }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("voiceLab.clone.title")}</DialogTitle>
          <DialogDescription>{t("voiceLab.clone.hint", { seconds: limit })}</DialogDescription>
        </DialogHeader>

        <label className="space-y-1 text-xs font-medium">
          {t("voiceLab.clone.name")}
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("voiceLab.clone.namePlaceholder")} maxLength={48} />
        </label>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInput}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) setAudio({ blob: file, label: file.name, extension: extensionOf(file) })
                e.target.value = ""
              }}
            />
            <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()} disabled={recording}>
              <Upload /> {t("voiceLab.clone.file")}
            </Button>
            <Button size="sm" variant={recording ? "destructive" : "outline"} onClick={() => void toggleRecording()}>
              {recording ? <Square /> : <Mic />} {recording ? t("voiceLab.clone.stopRecord") : t("voiceLab.clone.record")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{recording ? t("voiceLab.clone.recording") : (audio?.label ?? t("voiceLab.clone.noFile"))}</p>
        </div>

        <label className="space-y-1 text-xs font-medium">
          {t("voiceLab.clone.transcript")}
          <Textarea value={transcript} onChange={(e) => setTranscript(e.target.value)} placeholder={t("voiceLab.clone.transcriptPlaceholder")} rows={3} />
        </label>

        <fieldset className="space-y-1.5 rounded-lg border p-3">
          {(["self", "authorized"] as const).map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input type="radio" name="clone-basis" checked={basis === value} onChange={() => setBasis(value)} />
              {t(value === "self" ? "voiceLab.clone.basisSelf" : "voiceLab.clone.basisAuthorized")}
            </label>
          ))}
          <label className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
            <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>{t("voiceLab.clone.consent")}</span>
          </label>
        </fieldset>

        {error && <p className="text-xs text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={recording || busy}>
            {t("voiceLab.clone.close")}
          </Button>
          <Button onClick={() => void save()} disabled={busy || recording || !agreed}>
            {busy ? t("voiceLab.clone.saving") : t("voiceLab.clone.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
