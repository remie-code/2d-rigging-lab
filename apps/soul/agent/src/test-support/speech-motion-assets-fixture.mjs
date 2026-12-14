import { connectChannel } from "../channel/channel-client.mjs";
import { createSpeechSentenceMotionInput, decideSpeechSentenceMotion } from "../mind/speech-sentence-motion.mjs";

const [url, performanceId] = process.argv.slice(2);
const channel = await connectChannel(url);
const key = { generation: 1, sectionIndex: 0 };
let description;
const input = createSpeechSentenceMotionInput({ recentConversation: "直前の会話" })("実際の発話。");
const decision = await decideSpeechSentenceMotion(input, async ({ cachedPrefix }) => {
  const prefix = performanceId + "\t";
  const line = cachedPrefix.split("\n").find(entry => entry.startsWith(prefix));
  if (line) description = JSON.parse(line.slice(prefix.length));
  return { answers: {
    speech_sentence_performance: { type: "choice", choice: performanceId },
    speech_sentence_attention: { type: "choice", choice: "game" }
  } };
}, channel.speechMotions);
await channel.sendMotion({ ...key, op: "begin" });
const { result, error } = await channel.sendMotion({ ...key, op: "play", performanceId, attentionTargetId: "game" });
const { result: speech } = await channel.openSpeech("external-motion-test");
process.send({
  description, decision, result, error, speech,
  archive: channel.speechMotions?.definitionArchive,
  pair: channel.speechMotions?.pairs.find((candidate) => candidate.performanceId === performanceId)
});
