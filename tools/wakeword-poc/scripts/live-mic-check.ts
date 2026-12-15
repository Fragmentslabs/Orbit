/**
 * DISABLED BY DEFAULT. NOT run by this PoC. For a short test with a real microphone, to be run by the user.
 *
 * This script does not open the microphone itself: it reads raw PCM16 16 kHz mono from STDIN and prints
 * detections (keyword, time). Nothing is written to disk and nothing leaves the machine. You choose the
 * capture command and you stop it (Ctrl-C), for example with ffmpeg (not installed by this PoC):
 *
 *   ORBIT_WAKEWORD_LIVE_MIC=yes \
 *   ffmpeg -loglevel error -f avfoundation -i ":0" -ar 16000 -ac 1 -f s16le - \
 *     | node --experimental-transform-types scripts/live-mic-check.ts giga-all 0.2 1.5 --yes
 *
 * Both the environment variable and `--yes` are required, otherwise it exits immediately.
 * Suggested protocol (see REPORT.md): 10 minutes of normal talk/TV/music without the word to count
 * false accepts, then 20 repetitions of "Orbit" / "Ei Orbit" at normal and low voice, 0.5 m and 2 m.
 */
import { buildSherpa, SHERPA_CANDIDATES } from "../src/eval/candidates.ts"

const [cand, thr, boost] = process.argv.slice(2)
if (process.env.ORBIT_WAKEWORD_LIVE_MIC !== "yes" || !process.argv.includes("--yes")) {
  console.error("live-mic-check is disabled. Read the header of this file; it needs ORBIT_WAKEWORD_LIVE_MIC=yes and --yes.")
  process.exit(2)
}
const det = buildSherpa(SHERPA_CANDIDATES[cand], { threshold: Number(thr), boost: Number(boost) })
let carry = Buffer.alloc(0)
const t0 = Date.now()
process.stdin.on("data", async (chunk: Buffer) => {
  const buf = Buffer.concat([carry, chunk])
  const usable = buf.length - (buf.length % 2)
  carry = buf.subarray(usable)
  const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + usable))
  for (const d of await det.accept(pcm)) console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s  ${d.keyword}`)
})
process.stdin.on("end", () => det.dispose())
