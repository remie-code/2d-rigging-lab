import { fileURLToPath } from 'node:url'

// The viewer always uses the active set. CLI checks can also address the
// archived 30 s run or the unpublished 5 min run without swapping directories.
export function datasetRoot(option) {
  const root = new URL('./tmp/', import.meta.url)
  if (option === undefined) return fileURLToPath(root)
  if (option === '--initial') return fileURLToPath(new URL('initial-30s/', root))
  if (option === '--stage') return fileURLToPath(new URL('stage-5min/', root))
  throw new Error('Expected --initial, --stage or no option')
}
