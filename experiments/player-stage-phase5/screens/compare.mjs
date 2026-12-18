import { relative } from "./reference.mjs";

const background = {
  title: "#252830", nav: "#252830", footer: "#252830", body: "#14161b", selected: "#22463f"
};
const hex = value => value.match(/^rgb\((.+)\)$/)?.[1].split(", ")
  .map(n => Number(n).toString(16).padStart(2, "0")).join("");
const colorDiff = (a, b) => Math.max(...[1, 3, 5].map(i =>
  Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));

function overlaps([x, y, w, h], [a, b, c, d]) {
  return Math.min(x + w, a + c) - Math.max(x, a) > 0.5 &&
    Math.min(y + h, b + d) - Math.max(y, b) > 0.5;
}

function contains([x, y, w, h], [a, b, c, d]) {
  return a >= x - 0.5 && b >= y - 0.5 && a + c <= x + w + 0.5 && b + d <= y + h + 0.5;
}

export function assess(row, rows, size, scale) {
  const { ref, rects, issues, styles, viewport } = row;
  const [w, h] = viewport;
  const compact = String(size) === "820,560" && ref.image !== "main";
  if ((!compact && String(size) !== String(ref.size)) || String(viewport) !== String(size) ||
      scale !== row.scale || row.pixels.some((n, i) => Math.abs(n - scale * size[i]) > 0.5))
    issues.push("window-size");
  const fixed = ref.image === "main" ? {
    title: [0, 0, w, 40], identity: [0, 40, w, 108], status: [0, 148, w, 54],
    footer: [0, h - 54, w, 54]
  } : { title: [0, 0, w, 40], nav: [0, 40, compact ? 208 : 260, h - 40] };
  const main = ref.image === "main";
  const children = main
    ? { body: ["identity", "status", "action"], footer: ["stage"] }
    : { nav: ["selected", "stage"], body: ["heading", "action"] };
  for (const [parent, names] of Object.entries(children)) {
    for (const name of names) if (rects[parent] && rects[name] && !contains(rects[parent], rects[name]))
      issues.push("outside " + parent + "/" + name);
  }
  const groups = main
    ? [["title", "body", "footer"], ["identity", "status", "action", "stage"]]
    : [["title", "nav", "body"], ["selected", "stage"], ["heading", "action"]];
  for (const group of groups) for (const [i, a] of group.entries()) {
    for (const b of group.slice(i + 1))
      if (rects[a] && rects[b] && overlaps(rects[a], rects[b])) issues.push("overlap " + a + "/" + b);
  }
  const previous = rows.find(item => item.ref.partner === ref.partner &&
    (item.ref.image === "main") === main && String(item.viewport) === String(viewport) && item.scale === row.scale);
  row.deltas = {};
  for (const [name, original] of Object.entries(ref.rects)) {
    const r = rects[name];
    if (!r) {
      issues.push("required " + name);
      continue;
    }
    // Main strips may be full width or nested inside the 16 DIP body padding.
    const expectedRect = fixed[name]?.slice();
    if (main && (name === "identity" || name === "status") && Math.abs(r[0] - 16) <= 0.5) {
      expectedRect[0] = 16;
      expectedRect[2] -= 32;
    }
    if (expectedRect?.some((n, i) => Math.abs(r[i] - n) > 0.5)) issues.push("DIP " + name);
    if (name === "heading" && Math.abs(r[0] - (compact ? 224 : 288)) > 0.5) issues.push("content-inset");
    if (name === "heading" && styles[name].font !== "28px") issues.push("heading-font");
    if (name === "action" && r[3] < 34) issues.push("action-height");
    if (name === "stage" && main && r[0] + r[2] / 2 < w / 2) issues.push("stage-position");
    const prior = (name === "action" || name === "selected")
      ? rows.find(item => item.id === row.id && item.ref.partner === ref.partner && String(item.viewport) === String(viewport) &&
          item.scale === row.scale) : previous;
    if (["nav", "stage", "action", "selected", "status", "identity", "footer"].includes(name) &&
        prior?.rects[name]?.some((n, i) => Math.abs(n - r[i]) > 0.5)) issues.push("shift " + name);

    const expected = background[name] ?? (name === "action" &&
      ["host", "characters", "framing", "diagnostics"].includes(row.id) ? "#58edc6" : null);
    if (expected && hex(styles[name].background) !== expected.slice(1)) issues.push("background " + name);
    const ink = name === "heading" || name === "title" ? "#f6f7fa" : name === "selected" ? "#58edc6" : null;
    if (ink && hex(styles[name].color) !== ink.slice(1)) issues.push("text " + name);

    // Mock differences are observations, not pixel-perfect acceptance criteria.
    const base = relative(original, ref.crop);
    const delta = relative(r, [0, 0, w, h]).map((v, i) => +((v - base[i]) * 100).toFixed(2));
    const rgb = ref.colors[name] && row.colors[name] ? colorDiff(ref.colors[name], row.colors[name]) : null;
    if (ref.colors[name] && !row.colors[name]) issues.push("missing-color " + name);
    row.deltas[name] = { delta, rgb };
  }
}

function esc(text) {
  return String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function report(rows, synthetic) {
  const heading = synthetic ? "W1 検出試験用の合成画面（製品画像ではありません）" : "実装画面・合成データ";
  const sections = rows.map(row => {
    const { ref, state, id, viewport, issues, deltas } = row;
    const [x, y, w, h] = ref.crop;
    const mock = `../../../../../../discussion/runtime-player/screens/player-stage-phase5/${ref.image}.png`;
    const stats = Object.entries(deltas).map(([k, { delta, rgb }]) =>
      `<tr><th>${k}</th><td>${delta.join(" / ")}</td><td>${ref.colors[k] ?? "—"} → ${row.colors[k] ?? "—"}</td><td>${rgb ?? "—"}</td></tr>`).join("");
    return `<section><h2>${esc(id)}　${ref.partner ? "相方" : "本人"}　${esc(state)}　${viewport.join("×")} DIP　${row.scale * 100}%</h2>
      <div class="pair" style="max-width:${viewport[0] * 2 + 16}px"><div>案
      <div class="crop" style="aspect-ratio:${w}/${h}"><img alt="画面案" src="${mock}" style="width:${100 * ref.pixels[0] / w}%;left:${-100 * x / w}%;top:${-100 * y / h}%"></div></div>
      <div>${synthetic ? "合成" : "実装"}<a href="${row.file}"><img alt="候補" src="${row.file}"></a></div></div>
      <p>${ref.label ?? (ref.partner ? "接続状態" : "正面合わせ")}　<strong>${esc(issues.join("、") || "規定差なし")}</strong></p>
      <table><tr><th>領域</th><th>相対差 x / y / 幅 / 高さ（ポイント）</th><th>案 → 候補</th><th>RGB最大差</th></tr>${stats}</table></section>`;
  });
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><title>${heading}</title>
    <style>body{font:15px system-ui;margin:24px;background:#14161b;color:#f6f7fa}
    .pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}img{display:block;width:100%}
    .crop{overflow:hidden;position:relative}.crop img{position:absolute}strong{color:#58edc6}
    th,td{padding:4px 16px;text-align:left}section{border-top:1px solid #50545d;padding-bottom:28px}</style>
    <h1>${heading}</h1><p>案との差は観察値です。小窓の反転は比較対象外です。</p>${sections.join("")}</html>`;
}
