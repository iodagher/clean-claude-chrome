// Claude Side Window
//
// The Claude extension puts each Claude Code session's tab group into whatever
// Chrome window you used last, and older clients open a new focused window
// for it. This worker notices those groups the moment they are created and
// moves them into one window that belongs to Claude and stays minimized.
// Claude keeps full use of Chrome (your sign-ins, every site); its tabs just
// live somewhere else.

const HOME_URL = chrome.runtime.getURL("window.html");
// Claude's groups start on chrome://newtab/. The ChatGPT extension (which
// Codex drives) starts its agent groups on about:blank; those stay put.
const BLANK_URL = /^(chrome:\/\/newtab\/?)?$/;
const LOG_LIMIT = 20;

// ---- Claude's window ------------------------------------------------------

// The id lives in local storage so it survives a reload of this extension
// (session storage does not). Window ids restart with the browser, so it is
// cleared when Chrome starts.
async function getClaudeWindowId() {
  const { claudeWindowId } = await chrome.storage.local.get("claudeWindowId");
  if (claudeWindowId == null) return null;
  try {
    await chrome.windows.get(claudeWindowId);
    return claudeWindowId;
  } catch {
    await chrome.storage.local.remove("claudeWindowId");
    return null;
  }
}

chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.remove("claudeWindowId");
});

// A reload of this extension turns its home tab into a plain New Tab. Put the
// home page back.
async function restoreHomeTab() {
  const id = await getClaudeWindowId();
  if (id == null) return;
  const tabs = await chrome.tabs.query({ windowId: id, pinned: true });
  if (tabs.some((t) => (t.url || t.pendingUrl) === HOME_URL)) return;
  const stale = tabs.find((t) => BLANK_URL.test(t.pendingUrl || t.url || ""));
  if (stale) await chrome.tabs.update(stale.id, { url: HOME_URL });
  else await chrome.tabs.create({ windowId: id, url: HOME_URL, pinned: true, index: 0, active: false });
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== "update") return;
  await restoreHomeTab();
  const id = await getClaudeWindowId();
  if (id != null) await closeIfEmpty(id);
});

async function windowState(id) {
  return (await chrome.windows.get(id).catch(() => null))?.state ?? "gone";
}

// Minimizes Claude's window unless you are looking at it right now. On
// macOS 26 Chrome can report the window as minimized while it is still on
// screen, so this asks again rather than trusting the reported state. Asking
// again does nothing when the window really is minimized.
async function keepMinimized(id) {
  const win = await chrome.windows.get(id).catch(() => null);
  if (!win || win.focused) return;
  await chrome.windows.update(id, { state: "minimized" });
}

let creating = null;

// One shared promise, so two sessions starting at once still get one window.
function ensureClaudeWindow() {
  creating ??= (async () => {
    const existing = await getClaudeWindowId();
    if (existing != null) return existing;
    let win;
    try {
      // Passing focused: false makes Chrome on the Mac show the window in
      // front first and ignore the minimized state.
      win = await chrome.windows.create({ url: HOME_URL, type: "normal", state: "minimized" });
      if (win.state !== "minimized") await chrome.windows.update(win.id, { state: "minimized" });
    } catch {
      win = await chrome.windows.create({ url: HOME_URL, type: "normal", focused: false });
      await chrome.windows.update(win.id, { state: "minimized" });
    }
    await chrome.storage.local.set({ claudeWindowId: win.id });
    await chrome.storage.session.set({ createdState: win.state });
    if (win.tabs?.[0]?.id != null) await chrome.tabs.update(win.tabs[0].id, { pinned: true }).catch(() => {});
    // A new window can finish opening on screen after the first minimize;
    // minimize it again once it has settled.
    for (const ms of [1500, 5000]) setTimeout(() => keepMinimized(win.id).catch(() => {}), ms);
    return win.id;
  })().finally(() => {
    creating = null;
  });
  return creating;
}

// ---- Your windows -----------------------------------------------------------

// Most recent first. Kept as a short list because an old-style client focuses
// its own new window just before its group appears.
async function rememberFocus(windowId) {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (windowId === (await getClaudeWindowId())) return;
  const { focusHistory = [] } = await chrome.storage.session.get("focusHistory");
  const next = [windowId, ...focusHistory.filter((id) => id !== windowId)].slice(0, 6);
  await chrome.storage.session.set({ focusHistory: next });
}

async function refocusYourWindow(skipWindowId) {
  const { focusHistory = [] } = await chrome.storage.session.get("focusHistory");
  const claudeWindowId = await getClaudeWindowId();
  for (const id of focusHistory) {
    if (id === skipWindowId || id === claudeWindowId) continue;
    try {
      await chrome.windows.update(id, { focused: true });
      return;
    } catch {}
  }
}

// ---- Spotting Claude's groups ---------------------------------------------

// Claude Code's groups start as one fresh, background New Tab. Older clients
// instead open a new window that holds nothing but the group. A group you make
// yourself starts from a tab you are on, so it never matches.
async function claudeGroupInfo(group) {
  const tabs = await chrome.tabs.query({ groupId: group.id });
  if (tabs.length === 0) return null;
  if (!tabs.every((t) => BLANK_URL.test(t.pendingUrl || t.url || ""))) return null;
  const windowTabs = await chrome.tabs.query({ windowId: group.windowId });
  const ownWindow = windowTabs.every((t) => t.groupId === group.id);
  if (ownWindow || tabs.every((t) => !t.active)) return { tabs, ownWindow };
  return null;
}

async function log(entry) {
  const { moves = [] } = await chrome.storage.session.get("moves");
  await chrome.storage.session.set({ moves: [{ at: Date.now(), ...entry }, ...moves].slice(0, LOG_LIMIT) });
}

async function handleNewGroup(group) {
  if (group.windowId === (await getClaudeWindowId())) return;
  const info = await claudeGroupInfo(group);
  if (!info) return;
  const target = await ensureClaudeWindow();
  if (group.windowId === target) return;
  const states = { start: await windowState(target) };
  await chrome.tabGroups.move(group.id, { windowId: target, index: -1 });
  states.afterMove = await windowState(target);
  await chrome.tabs.update(info.tabs[0].id, { active: true }).catch(() => {});
  states.afterActivate = await windowState(target);
  // The emptied window of an old-style client closes on its own; give focus
  // back to the window you were in.
  if (info.ownWindow) await refocusYourWindow(group.windowId);
  await keepMinimized(target);
  states.end = await windowState(target);
  const moved = await chrome.tabGroups.get(group.id).catch(() => null);
  const { createdState } = await chrome.storage.session.get("createdState");
  if (createdState) states.created = createdState;
  await chrome.storage.session.remove("createdState");
  await log({ groupId: group.id, title: moved?.title || "", from: group.windowId, to: target, ok: moved?.windowId === target, states });
  // Hovering the toolbar button shows what happened last.
  const { moves = [] } = await chrome.storage.session.get("moves");
  await chrome.action.setTitle({
    title: `Show or hide Claude's window\nMoved ${moves.length} Claude tab group${moves.length === 1 ? "" : "s"} there this session`,
  });
}

// ---- Events -----------------------------------------------------------------

chrome.tabGroups.onCreated.addListener((group) => {
  handleNewGroup(group).catch((err) => log({ groupId: group.id, error: String(err) }));
});

chrome.windows.onFocusChanged.addListener(
  (windowId) => {
    rememberFocus(windowId).catch(() => {});
  },
  { windowTypes: ["normal"] }
);

// When Claude starts loading a page in its window, bring that tab to the
// front of Claude's window, so a peek at the window shows what it is doing.
// This never focuses or un-minimizes the window.
chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (change.status !== "loading" || tab.active || tab.pinned) return;
  if (tab.windowId !== (await getClaudeWindowId())) return;
  chrome.tabs.update(tabId, { active: true }).catch(() => {});
});

// Once Claude has closed all of its tabs, close its window too, so nothing
// lingers in the Dock. Wait a moment first, since Claude sometimes closes its
// last tab right before opening the next one.
async function closeIfEmpty(windowId) {
  const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
  if (tabs.length > 0 && tabs.every((t) => (t.url || t.pendingUrl) === HOME_URL)) {
    await chrome.windows.remove(windowId).catch(() => {});
  }
}

chrome.tabs.onRemoved.addListener(async (tabId, { windowId, isWindowClosing }) => {
  if (isWindowClosing || windowId !== (await getClaudeWindowId())) return;
  setTimeout(() => closeIfEmpty(windowId).catch(() => {}), 5000);
});

// A new tab in Claude's window must not bring the window back up.
chrome.tabs.onCreated.addListener(async (tab) => {
  const id = await getClaudeWindowId();
  if (tab.windowId === id) keepMinimized(id).catch(() => {});
});

// ---- Picking up edits ---------------------------------------------------------

// Chrome runs an unpacked extension's old code until someone presses Reload
// on chrome://extensions. Instead, check the files on disk every few minutes
// and reload when they change.
async function sourceStamp() {
  const texts = await Promise.all(
    ["manifest.json", "background.js"].map((f) => fetch(chrome.runtime.getURL(f), { cache: "no-store" }).then((r) => r.text()))
  );
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texts.join("\n")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Recorded when Chrome loads this code. Taking it when the worker starts
// would be wrong: Chrome restarts the worker with the code it loaded, even
// if the files have changed since.
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.set({ loadedStamp: await sourceStamp() });
});

// Creating the alarm again would restart its clock every time Chrome wakes
// this worker, so it might never go off.
const CHECK_MINUTES = 5;
chrome.alarms.get("check-source").then((alarm) => {
  if (alarm?.periodInMinutes !== CHECK_MINUTES) chrome.alarms.create("check-source", { periodInMinutes: CHECK_MINUTES });
});
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "check-source") return;
  const { loadedStamp } = await chrome.storage.local.get("loadedStamp");
  if (loadedStamp && (await sourceStamp()) !== loadedStamp) chrome.runtime.reload();
});

// Toolbar button: show Claude's window, or minimize it again.
chrome.action.onClicked.addListener(async () => {
  const id = await ensureClaudeWindow();
  const win = await chrome.windows.get(id);
  if (win.state === "minimized" || !win.focused) {
    await chrome.windows.update(id, { state: "normal", focused: true });
  } else {
    await chrome.windows.update(id, { state: "minimized" });
  }
});
