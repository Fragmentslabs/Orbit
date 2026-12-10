import { getMotion, motionAudioUrl, registeredMotionUrl } from './motion-store'
import { measureMotionLayers } from './motion-layers'
import { motionAudioTracks } from './motion-audio'
import { motionVideoAudioTracks } from './motion-video-audio'

/**
 * What the motion tab asks on load and on every change of the file: who enters and leaves the scene,
 * measured offscreen through the same scheme as the preview, and the piece's soundtrack with it.
 * One function for `motion:layers` and for a paired desktop asking the same of this machine.
 */
export async function motionLayersResult(id: string) {
  const url = await registeredMotionUrl(id)
  if (!url) throw new Error('this composition is no longer registered — ask the agent to open it again (motion_preview)')
  const measured = await measureMotionLayers(id, url)
  const entry = await getMotion(id)
  // The tracks come out of the SAME resolution the render uses (motion-audio): what the
  // tab draws and plays is, by construction, what the render will mix — at
  // the same instants. A broken manifest does NOT bring down the layer measurement:
  // it becomes an error track, because a piece silent with no explanation is worse than one
  // that says what happened.
  const audio = await (async () => {
    if (!entry) return null
    try {
      const tracks = await motionAudioTracks(entry.folder, undefined, await motionVideoAudioTracks(entry.folder, measured.videos))
      if (!tracks.length) return null
      return {
        tracks: tracks.map((track) => ({
          name: track.name,
          url: motionAudioUrl(id, track.path),
          start: track.start,
          end: track.end ?? null,
          offset: track.offset ?? 0,
          // What the render applies to the level: the preview follows the same numbers.
          gainDb: track.gainDb,
          fadeIn: track.fadeIn,
          fadeOut: track.fadeOut,
          automation: track.fx?.automation ?? [],
        })),
        error: null,
      }
    } catch (err) {
      return { tracks: [], error: err instanceof Error ? err.message : String(err) }
    }
  })()
  return { ...measured, audio }
}
