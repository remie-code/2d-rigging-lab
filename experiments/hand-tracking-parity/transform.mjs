import { liveInput } from '../../../hand-tracking/experiments/player-hand-tracking/avatar/live.mjs'
import { rigFromProbe } from '../../../hand-tracking/experiments/player-hand-tracking/avatar/arm-ik.mjs'

try {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const { rig, faces, frames } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  const transform = liveInput(rigFromProbe(rig))
  // Separate histories inside liveInput. Preserve every observation before sampling at 60 Hz.
  process.stdout.write(JSON.stringify({
    faces: faces.map(transform),
    frames: frames.map(frame => transform({ ...frame, type: 'frame' })),
  }))
} catch {
  process.exitCode = 1
}
