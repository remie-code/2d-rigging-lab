// @ts-check

const onOff = (/** @type {unknown} */ value) => value === true ? "ON" : value === false ? "OFF" : "確認中";

/**
 * たたんだままでも、何をモデルに渡しているかが分かる一行。
 * @param {any} settings snapshot  @param {boolean} ocrEnabled 画面の文字起こし（保存中は選んだ値）
 */
export function materialSummary(settings, ocrEnabled) {
  const { directAudio, windowAudio } = settings?.streamPrep ?? {};
  const count = settings?.visionHistory?.frameCount;
  const images = Number.isInteger(count) ? `画像 ${count}枚` : "画像 確認中";
  // 対応しないモデルでは、保存した値が ON でも音は渡らない。
  const sound = (/** @type {unknown} */ value) => value === true && settings?.directAudioSupported === false ? "未対応" : onOff(value);
  return [images, `画面の文字 ${onOff(ocrEnabled)}`, `配信者の声 ${sound(directAudio?.stream)}`, `窓の音 ${sound(windowAudio?.stream)}`].join("・");
}
