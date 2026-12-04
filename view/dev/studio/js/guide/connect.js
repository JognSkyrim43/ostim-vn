/* "Connect your AI": the ready-made settings for OpenCode, Claude Desktop, Claude Code, Cursor and any other MCP app.
   The link is plain MCP: the Studio's local address (/mcp, streamable HTTP), or for apps that only start a command,
   OStimVNStudio.exe --mcp (the desktop app). window.OsvConnect.render() -> element; open() shows it in a window. */
(function () {
  "use strict";
  const U = () => window.BuildUtil;
  const h = (...a) => U().h(...a);
  const url = () => location.origin + "/mcp";
  const exe = () => (window.Store && Store.app && Store.app.exe) || "";
  const json = (v) => JSON.stringify(v, null, 2);

  function copyBtn(get) {
    const b = h("button", { text: "Copy" });
    b.onclick = async () => {
      const t = get();
      try { await navigator.clipboard.writeText(t); }
      catch (e) { const ta = h("textarea", { value: t }); document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
      b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1400);
    };
    return b;
  }
  const code = (text) => h("div", { class: "cn-code" }, h("pre", { text }), copyBtn(() => text));
  const p = (t) => h("p", {}, t);
  const dim = (t) => h("p", { class: "dim" }, t);

  const CLIENTS = [
    { id: "opencode", name: "OpenCode", tag: "recommended", body() {
      const e = exe();
      const remote = { $schema: "https://opencode.ai/config.json", mcp: { ostimvn: { type: "remote", url: url(), enabled: true, oauth: false } } };
      const local = { $schema: "https://opencode.ai/config.json", mcp: { ostimvn: { type: "local", command: [e || "<folder>/OStimVNStudio.exe", "--mcp"], enabled: true } } };
      return [
        p("Put this in opencode.json in the folder you start OpenCode in (or in ~/.config/opencode/opencode.json for every folder), then start OpenCode there:"),
        code(json(remote)),
        e ? dim("Or let OpenCode start the link itself (it passes the calls on to this window):") : null,
        e ? code(json(local)) : null,
        dim("For adult stories pick a DeepSeek model with an OpenCode Go subscription: in OpenCode type /models and choose one under OpenCode Go."),
      ];
    } },
    { id: "claude-desktop", name: "Claude Desktop", body() {
      const e = exe();
      const cfg = { mcpServers: { ostimvn: e ? { command: e, args: ["--mcp"] } : { command: "npx", args: ["-y", "mcp-remote", url()] } } };
      return [
        p("In Claude Desktop: Settings > Developer > Edit Config. Add this to claude_desktop_config.json, save, and restart Claude Desktop:"),
        code(json(cfg)),
        e ? null : dim("This form needs Node.js (npx). The desktop app's OStimVNStudio.exe --mcp needs nothing else."),
      ];
    } },
    { id: "claude-code", name: "Claude Code", body() {
      return [
        p("Run this once in a terminal:"),
        code(`claude mcp add --transport http ostimvn ${url()}`),
        dim("Then start claude and ask for your story; /mcp shows the link."),
      ];
    } },
    { id: "cursor", name: "Cursor", body() {
      return [
        p("Cursor Settings > MCP > Add new MCP server, or put this in ~/.cursor/mcp.json:"),
        code(json({ mcpServers: { ostimvn: { url: url() } } })),
      ];
    } },
    { id: "other", name: "Other", body() {
      const e = exe();
      return [
        p("Any app that speaks MCP works. The address (streamable HTTP):"),
        code(url()),
        e ? p("Or, for apps that start a command (stdio):") : null,
        e ? code(`"${e}" --mcp`) : dim("Apps that can only start a command: use the desktop app's OStimVNStudio.exe --mcp."),
        dim("The Studio must stay open while the AI works: its changes show up here as it makes them."),
      ];
    } },
  ];

  function render(opts) {
    opts = opts || {};
    let cur = opts.client || (window.Prefs && Prefs.get("aiClient")) || "opencode";
    const body = h("div", { class: "cn-body" });
    const tabs = h("div", { class: "cn-tabs", role: "tablist" });
    const status = h("p", { class: "ai-status" });
    const show = () => {
      U().clear(tabs); U().clear(body);
      for (const c of CLIENTS) tabs.append(h("button", { role: "tab", "aria-selected": String(c.id === cur), class: c.id === cur ? "on" : "", "data-client": c.id,
        onclick: () => { cur = c.id; if (window.Prefs) Prefs.set({ aiClient: cur }); show(); } }, c.name, c.tag ? h("span", { class: "cn-tag", text: c.tag }) : null));
      body.append(...CLIENTS.find((c) => c.id === cur).body().filter(Boolean));
    };
    const upd = () => { if (!window.OsvMcpBridge) return; const w = OsvMcpBridge.words(); status.className = "ai-status " + w.cls; status.textContent = w.text + (w.cls === "on" ? "." : ": the dot turns green when your AI makes its first call."); };
    show(); upd();
    // the guide redraws its card often: a status line no longer on the page stops listening
    if (window.OsvMcpBridge) { const off = OsvMcpBridge.onStatus(() => { if (status.isConnected) upd(); else off(); }); }
    return h("div", { class: "cn" }, tabs, body, status);
  }

  function open(opts) {
    const d = U().dialog("Connect your AI", render(opts), [h("span", { class: "grow" }), h("button", { class: "primary", text: "Done", onclick: () => d.close() })]);
    d.box.classList.add("md-connect");
    return d;
  }

  window.OsvConnect = { render, open, url };
})();
