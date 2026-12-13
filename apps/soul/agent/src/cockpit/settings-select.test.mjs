import { test } from "node:test";
import assert from "node:assert/strict";
import { SettingsSelect } from "./ui/settings/select.mjs";

const prefix = "ゲームの窓".repeat(30) + "x".repeat(180);
const options = ["A", "B"].map(suffix => ({ value: "id-" + suffix, label: prefix + suffix }));

test("SettingsSelect は候補の末尾まで残し、全文確認には選択中の表示名だけを渡す", () => {
  const onChange = () => {};
  const [select, preview] = SettingsSelect({ id: "window", options, value: "id-B", disabled: true, onChange });
  assert.equal(select.type, "select");
  assert.equal(select.props.id, "window");
  assert.equal(select.props.disabled, true);
  assert.equal(select.props.onChange, onChange);
  assert.deepEqual(select.props.children.map(o => o.props.children), [prefix + "A", prefix + "B"]);
  assert.equal(preview.props["data-label"], prefix + "B");
  assert.equal(preview.props.popover, "manual");
  assert.equal(SettingsSelect({ options: [], value: "hidden" })[1].props["data-label"], "");
});

test("省略時はフォーカスとホバーで開く。長文をスクロールし、Escape は全文だけ閉じる", () => {
  const [select] = SettingsSelect({ options });
  const props = select.props;
  let open = false;
  const preview = {
    dataset: { label: prefix }, scrollTop: 0, scrollHeight: 400, clientHeight: 100,
    showPopover() { open = true; },
    hidePopover() { open = false; },
    matches(selector) { return selector === ":popover-open" && open; }
  };
  const currentTarget = { nextElementSibling: preview, clientWidth: 100, scrollWidth: 100 };
  let stopped = false;
  const event = { currentTarget, preventDefault() {}, stopPropagation() { stopped = true; } };
  props.onFocus(event);
  assert.equal(open, false);
  currentTarget.scrollWidth = 500;
  props.onFocus(event);
  assert.equal(open, true);
  props.onKeyDown({ ...event, key: "PageDown" });
  assert.equal(preview.scrollTop, 80);
  props.onKeyDown({ ...event, key: "Escape" });
  assert.equal(open, false);
  assert.equal(stopped, true);
  stopped = false;
  props.onKeyDown({ ...event, key: "Escape" });
  assert.equal(stopped, false);
  props.onMouseEnter(event);
  assert.equal(open, true);
  props.onWheel({ ...event, deltaY: 60 });
  assert.equal(preview.scrollTop, 60);
  props.onMouseLeave(event);
  assert.equal(open, false);
  props.onFocus(event);
  props.onKeyDown({ ...event, key: " " });
  assert.equal(open, false);
  assert.equal(stopped, false);
});
