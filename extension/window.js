// Lists the tab groups the worker has moved into this window.

async function render() {
  const { moves = [] } = await chrome.storage.session.get("moves");
  const list = document.getElementById("log");
  if (moves.length === 0) return;
  list.replaceChildren(
    ...moves.map((m) => {
      const li = document.createElement("li");
      const time = new Date(m.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      li.textContent = m.error
        ? `${time} · could not move a group: ${m.error}`
        : `${time} · ${m.title || "Claude"}${m.ok ? "" : " (move not confirmed)"}` +
          (m.states ? ` · window: ${Object.entries(m.states).map(([k, v]) => `${k} ${v}`).join(", ")}` : "");
      return li;
    })
  );
}

render();
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.moves) render();
});
