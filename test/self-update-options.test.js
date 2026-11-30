import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

const source = readFileSync(new URL("../src/options.js", import.meta.url), "utf8");

function loadFunctions(context, names) {
  const blocks = names.map((name, index) => {
    const start = source.indexOf(`async function ${name}(`);
    assert.notEqual(start, -1, `missing options function: ${name}`);
    const next = names[index + 1]
      ? source.indexOf(`async function ${names[index + 1]}(`, start)
      : source.indexOf("function renderSelfUpdate(", start);
    assert.notEqual(next, -1, `missing end marker after ${name}`);
    return source.slice(start, next);
  });
  runInNewContext(blocks.join("\n"), context);
}

function makeNodes() {
  const nodes = new Map();
  return selector => {
    if (!nodes.has(selector)) nodes.set(selector, { disabled: false, textContent: "" });
    return nodes.get(selector);
  };
}

test("bindUpdateDirectory catches directory inspection errors and shows an actionable toast", async () => {
  for (const name of ["TypeMismatchError", "NotReadableError"]) {
    const messages = [];
    const state = { updateDirectoryHandle: null };
    let persisted = false;
    const error = new DOMException("permission changed", name);
    const context = {
      window: { showDirectoryPicker: async () => ({ kind: "directory" }) },
      isExtensionDirectory: async () => { throw error; },
      toast: message => messages.push(message),
      writeUpdateDirectory: async () => { persisted = true; },
      state,
      renderSelfUpdate() { throw new Error("must not render an unbound directory"); }
    };
    loadFunctions(context, ["bindUpdateDirectory"]);

    await context.bindUpdateDirectory();

    assert.deepEqual(messages, [`读取扩展目录失败：${error.message}`]);
    assert.equal(persisted, false);
    assert.equal(state.updateDirectoryHandle, null);
  }
});
test("installUpdateNow reports update and rollback errors and always re-enables its button", async () => {
  const messages = [];
  const $ = makeNodes();
  const directory = { kind: "directory" };
  const state = { updateDirectoryHandle: directory, update: { currentVersion: "0.8.0" } };
  const context = {
    $, state,
    toast: message => messages.push(message),
    fetchUpdateManifest: async () => ({ version: "0.9.0", zip: { url: "https://example.com/update.zip" } }),
    canSelfUpdate: () => true,
    fetch: async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }),
    applyUpdate: async ({ onBackup }) => {
      onBackup({ "manifest.json": { bytes: new ArrayBuffer(1) } });
      throw new Error("write failed");
    },
    restoreBackup: async () => { throw new Error("restore failed"); },
    readUpdateDirectory: async () => null,
    chrome: {
      runtime: { getManifest: () => ({ version: "0.8.0" }), reload() {} },
      storage: { local: { set: async () => {} } }
    }
  };
  loadFunctions(context, ["installUpdateNow"]);

  await context.installUpdateNow();

  assert.deepEqual(messages, ["更新失败：write failed；回滚也失败：restore failed"]);
  assert.equal($("#about-install-update").disabled, false);
  assert.equal($("#about-self-update-progress").textContent, "");
});
