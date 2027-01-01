// node scripts/verify-stage3d-speech.mjs stream|discord normal|interrupt|kill|all
// Supply a single local Player URL on stdin. Never include it in a command or diagnostic.
import { stdin, stdout } from "node:process";
import { runStage3dSpeech } from "../src/test-support/stage3d-speech.mjs";

try {
  const [venue, scenario] = process.argv.slice(2);
  if (process.argv.length !== 4 || stdin.isTTY) throw new Error();
  stdin.setEncoding("utf8");
  let url = "";
  for await (const chunk of stdin) {
    url += chunk;
    if (url.length > 4096) throw new Error();
  }
  await runStage3dSpeech(url.trim(), venue, scenario, event => stdout.write(JSON.stringify(event) + "\n"));
} catch {
  // A WebSocket or URL parser error may contain the token.
  process.stderr.write("Stage3D speech verification failed. Check the loopback Channel, venue and scenario.\n");
  process.exitCode = 1;
}
