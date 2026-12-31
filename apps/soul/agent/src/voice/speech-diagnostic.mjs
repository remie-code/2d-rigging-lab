// @ts-check
// 例外の code は英数字だけでも秘密を含み得る。通常診断と長期の発話記録で同じ固定語を使う。
const synthesisCodes = new Set([
  "elevenlabs_api_key_missing", "elevenlabs_tts_disconnected", "elevenlabs_tts_send_failed",
  "elevenlabs_tts_server_error", "elevenlabs_tts_turn_timeout", "elevenlabs_tts_unavailable",
  "tts_audio_query_failed", "tts_audio_query_invalid", "tts_synthesis_failed", "speech_wav_invalid",
  "timeline_build_failed", "voice_engine_disposed", "voice_synthesis_aborted", "voice_synthesis_failed",
  "voice_format_invalid", "voice_format_missing"
]);
const playbackCodes = new Set([
  "player_start_timeout", "player_end_timeout", "player_open_failed", "player_write_failed",
  "player_end_failed", "player_ownership_lost", "player_exited", "player_error", "player_stopped",
  "channel_closed", "channel_request_failed", "channel_send_failed", "channel_open_timeout",
  "server_hello_timeout", "speech_rejected", "speech_playback_failed", "reply_timeout",
  "channel_close_timeout", "channel_socket_error"
]);
const stages = new Set([
  "tts.audio_query", "tts.audio_query.parse", "tts.synthesis", "speech.wav.inspect", "speech.timeline.build",
  "voice.elevenlabs.connect", "voice.elevenlabs.connection", "voice.elevenlabs.send", "voice.elevenlabs.server",
  "voice.elevenlabs.turn", "voice.synthesis", "voice.synthesis.abort",
  "control_channel.close_timeout", "control_channel.close", "control_channel.hello_timeout",
  "control_channel.open_timeout", "control_channel.preflight", "control_channel.reply_timeout",
  "control_channel.reply", "control_channel.send", "control_channel.socket", "control_channel.timeout",
  "control_channel.rejection", "player.end", "player.ended", "player.error", "player.exit",
  "player.open", "player.started", "player.write"
]);

/** @param {unknown} stage @param {string} fallback */
export const speechStage = (stage, fallback) =>
  typeof stage === "string" && stages.has(stage) ? stage : fallback;

/** @param {unknown} code */
export const synthesisCode = (code) =>
  typeof code === "string" && synthesisCodes.has(code) ? code : "voice_synthesis_failed";

/** @param {unknown} code */
export const playbackCode = (code) =>
  typeof code === "string" && playbackCodes.has(code) ? code : "speech_playback_failed";
