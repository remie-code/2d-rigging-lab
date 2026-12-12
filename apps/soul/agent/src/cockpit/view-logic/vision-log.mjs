// The log retains a bounded set of complete image groups in memory.
export const MAX_VISION_LOG_IMAGE_CHARS = 12 * 1024 * 1024;
export const MAX_VISION_LOG_IMAGES = 24;

export function boundVisionLogEvent(event) {
  if (Array.isArray(event.frames)) {
    const chars = event.frames.reduce((sum, frame) => sum + (frame.jpegBase64?.length ?? 0), 0);
    if (event.frames.length <= MAX_VISION_LOG_IMAGES && chars <= MAX_VISION_LOG_IMAGE_CHARS) return event;
    return {
      ...event,
      frames: event.frames.map(({ jpegBase64, ...frame }) => frame),
      imagesUnavailable: true
    };
  }
  if ((event.jpegBase64?.length ?? 0) <= MAX_VISION_LOG_IMAGE_CHARS) return event;
  const { jpegBase64, ...metadata } = event;
  return { ...metadata, imagesUnavailable: true };
}
