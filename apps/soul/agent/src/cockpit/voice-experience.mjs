const LISTEN_MS = 2000;
// Closes a leak, it does not tune the experience. Never extend it.
const LIFETIME_MS = 30_000;

// What coughs and throat clearing became in the cough trials, in hiragana.
const COUGH_LIKE = new Set(["うん", "ん", "あ", "あっ", "え", "えっ", "あれ", "あは", "あはは", "はは", "ふふ", "ふっ", "ふっふっ"]);

function coughLike(text) {
  const kana = text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  return COUGH_LIKE.has(kana);
}

/**
 * The single moment a voice caught the ear, held until what follows has been
 * heard and written down. Marks arriving meanwhile belong to the same
 * experience and never move its origin. onReady signals a new opportunity.
 * onReset says the experience ended without being taken, so anything waiting
 * for it can go on.
 */
export function createVoiceExperience({
  nowImpl = Date.now, setTimeoutImpl = setTimeout, clearTimeoutImpl = clearTimeout,
  holdScreen = () => null, onReady = () => {}, onReset = () => {}, onEvent = () => {}
} = {}) {
  let current = null;
  let revision = 0;

  // Never log the words, the speaker or the picture.
  function log(kind, fields) {
    onEvent({ kind, atMs: nowImpl(), ...fields });
  }

  function arm(callback, atMs) {
    const timer = setTimeoutImpl(callback, Math.max(0, atMs - nowImpl()));
    timer?.unref?.();
    return timer;
  }

  function live() {
    return current && nowImpl() < current.atMs + LIFETIME_MS ? current : null;
  }

  function clear() {
    const { screen, listening, deadline } = current;
    current = null;
    clearTimeoutImpl(listening);
    clearTimeoutImpl(deadline);
    screen?.release();
  }

  function end(kind) {
    clear();
    log(kind);
    onReset();
  }

  // The first mark with words to hand over. What a cough often turns into is
  // never one of them, but a later mark that was heard keeps the experience.
  function usable({ marks }) {
    return marks.find(({ words }) => words?.text &&
      (words.outcome === "heard" || (words.outcome === "discarded" && !coughLike(words.text))));
  }

  function settle() {
    const { marks, listened, readyAtMs } = current;
    if (readyAtMs !== null) return;
    const complete = marks.every(mark => mark.words);
    if (complete && !marks.some(mark => mark.words.text)) return end("dropped");
    if (!listened || !marks[0].words) return;
    if (usable(current)) {
      current.readyAtMs = nowImpl();
      log("ready", { waitMs: Math.max(0, current.readyAtMs - current.atMs) });
      onReady();
    } else if (complete) end("dropped");
  }

  function mark({ id, speakerId, atMs, strength }) {
    if (current && !live()) end("expired");
    log("marked", { strength });
    if (current) {
      current.marks.push({ id, words: null });
      return;
    }
    const experience = current = {
      speakerId, atMs, readyAtMs: null, listened: false, taken: false,
      marks: [{ id, words: null }], screen: holdScreen()
    };
    experience.listening = arm(() => {
      if (current !== experience) return;
      experience.listened = true;
      settle();
    }, atMs + LISTEN_MS);
    experience.deadline = arm(() => {
      if (current === experience) end("expired");
    }, atMs + LIFETIME_MS);
  }

  function words({ id, outcome, text, seq }) {
    log("words", { outcome });
    const target = live()?.marks.find(mark => mark.id === id);
    if (!target || target.words) return;
    target.words = { outcome, text: outcome === "lost" ? null : text, seq };
    settle();
  }

  function snapshot(experience) {
    const { speakerId, atMs } = experience;
    const { text, seq } = usable(experience).words;
    const issued = revision;
    return {
      speakerId, atMs, readyAtMs: experience.readyAtMs ?? nowImpl(), text, seq: seq ?? null,
      screen: experience.screen?.peek() ?? null,
      // Once taken, the opportunity is used. Only a closed venue revokes it.
      isCurrent: () => issued === revision && (experience.taken || live() === experience)
    };
  }

  function peek() {
    const experience = live();
    return experience && experience.readyAtMs !== null ? snapshot(experience) : null;
  }

  // A reply to the speaker also uses up an experience still forming, so that
  // the same words are never answered twice.
  function take({ joining = false } = {}) {
    const experience = live();
    if (!experience || (experience.readyAtMs === null && !joining)) return null;
    if (!usable(experience)) {
      end("dropped");
      return null;
    }
    experience.taken = true;
    try { return snapshot(experience); }
    finally { clear(); }
  }

  return {
    mark, words, peek, take,
    formingSince() {
      const experience = live();
      return experience && experience.readyAtMs === null ? experience.atMs : null;
    },
    cancel() {
      revision++;
      if (current) end("dropped");
    }
  };
}
