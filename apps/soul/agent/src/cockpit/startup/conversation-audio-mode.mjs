// @ts-check

/**
 * A disabled interval invalidates sessions that may already contain audio,
 * even when the next Fire sees the setting back on.
 * @param {() => boolean} isRequired
 */
export function createConversationAudioMode(isRequired) {
  let disabledRevision = 0;

  return {
    /** @param {boolean} required */
    onSessionRequiredChange(required) {
      if (!required) disabledRevision += 1;
    },
    capture() {
      return { ephemeral: isRequired(), disabledRevision };
    },
    /** @param {{ ephemeral: boolean, disabledRevision: number } | null} accepted */
    isStale(accepted) {
      return accepted !== null &&
        (accepted.ephemeral !== isRequired() ||
          (accepted.ephemeral && accepted.disabledRevision !== disabledRevision));
    }
  };
}
