/**
 * The loudspeaker of the streaming call on the phone.
 *
 * expo-audio (SDK 57) has no raw-PCM playback: `AudioStream` only captures. What it does have is
 * `AudioPlaylist`, which plays queued sources back to back. So the desktop's PCM chunks are
 * merged by `PlaybackCore` into ~240 ms segments, each is wrapped in a small WAV, written to the
 * cache folder and appended to ONE playlist that keeps playing as segments arrive.
 *
 * Expected latency on top of the desktop's own: one file write + one native track load for the
 * FIRST segment (roughly 40-120 ms, unmeasured on a device), plus up to the first segment's
 * length (the first chunk is cut after 25 ms of quiet, so a lone short chunk is not held back).
 * Later segments are written while earlier ones play. Gapless joins depend on the platform
 * player and are NOT verified on a device: an underrun shows up as a short pause, never as lost
 * audio, because the core restarts the playlist at the next segment.
 *
 * Files are deleted on `clear` (a flush) and `release` (hang-up).
 */
import { createAudioPlaylist, type AudioPlaylist } from 'expo-audio'
import * as FileSystem from 'expo-file-system/legacy'
import type { PlayerStatus, SegmentPlayer } from './call-playback-core'

const STATUS_INTERVAL_MS = 100
/** The last track is "finished" once it is this close to its end and stopped. */
const END_TOLERANCE_SEC = 0.06

export interface CallPlayer extends SegmentPlayer {
  release(): void
}

export function createCallPlayer(onStatus: (status: PlayerStatus) => void): CallPlayer {
  const dir = `${FileSystem.cacheDirectory ?? ''}orbit-call/`
  let playlist: AudioPlaylist | null = null
  let chain: Promise<void> = Promise.resolve()
  // Bumped by clear(): writes still in flight for an older generation are thrown away.
  let generation = 0
  let files: string[] = []

  const ensure = (): AudioPlaylist => {
    if (playlist) return playlist
    const created = createAudioPlaylist({ updateInterval: STATUS_INTERVAL_MS, loop: 'none' })
    created.addListener('playlistStatusUpdate', (s) => {
      const last = s.currentIndex >= s.trackCount - 1
      const stopped = !s.playing && s.duration > 0 && s.currentTime >= s.duration - END_TOLERANCE_SEC
      onStatus({
        index: s.currentIndex,
        timeSec: s.currentTime,
        playing: s.playing,
        finished: last && (s.didJustFinish || stopped),
      })
    })
    playlist = created
    return created
  }

  const deleteFiles = (paths: string[]) => {
    for (const path of paths) void FileSystem.deleteAsync(path, { idempotent: true }).catch(() => undefined)
  }

  return {
    addSegment(wavBase64, index) {
      const mine = generation
      const uri = `${dir}${mine}-${index}.wav`
      chain = chain
        .then(async () => {
          if (mine !== generation) return
          await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined)
          await FileSystem.writeAsStringAsync(uri, wavBase64, { encoding: FileSystem.EncodingType.Base64 })
          if (mine !== generation) return deleteFiles([uri])
          files.push(uri)
          ensure().add({ uri })
        })
        .catch(() => undefined)
    },
    playFrom(index) {
      const mine = generation
      chain = chain.then(() => {
        if (mine !== generation || !playlist) return
        if (playlist.currentIndex !== index) playlist.skipTo(index)
        playlist.play()
      })
    },
    clear() {
      generation++
      const old = files
      files = []
      if (playlist) {
        try {
          playlist.pause()
          playlist.clear()
        } catch {
          /* already released */
        }
      }
      deleteFiles(old)
    },
    release() {
      this.clear()
      try {
        playlist?.destroy()
      } catch {
        /* already released */
      }
      playlist = null
    },
  }
}
