import * as vscode from "vscode";
import * as path from "node:path";
import * as fs from "node:fs";
import { buildReport, listSessions, findProjectDir } from "./core/index.ts";
import type { SessionReport } from "./core/index.ts";

let statusBar: vscode.StatusBarItem;
let out: vscode.OutputChannel;
let extensionUri: vscode.Uri; // เก็บไว้ตอน activate() → ใช้ทำ asWebviewUri ใน openPanel()
let projectDir: string | null = null;
let activeSessionId: string | null = null;
let pinnedSession = false; // user เลือก session เอง → ไม่ auto-switch ตาม mtime
let debounce: ReturnType<typeof setTimeout> | undefined;
let currentPanel: vscode.WebviewPanel | undefined;
let latestReport: SessionReport | undefined;

function log(msg: string) {
  out?.appendLine(`[${new Date().toISOString()}] ${msg}`);
  console.log(`[ctx-viz] ${msg}`); // โผล่ใน Debug Console ของหน้าต่างแม่ตอน F5
}

export function activate(context: vscode.ExtensionContext) {
  out = vscode.window.createOutputChannel("Context Window");
  extensionUri = context.extensionUri;
  context.subscriptions.push(out);
  log("activate() เริ่ม");

  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "contextWindow.openPanel";
  statusBar.text = "$(ctx-claude) …";
  statusBar.show(); // โชว์ทันทีเสมอ — กันกรณี error แล้ว status bar หายเงียบ
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand("contextWindow.openPanel", () => openPanel()),
    vscode.commands.registerCommand("contextWindow.selectSession", () => selectSession()),
    vscode.commands.registerCommand("contextWindow.refresh", () => refresh()),
  );

  try {
    const ws = vscode.workspace.workspaceFolders?.[0];
    log(`workspaceFolders[0] = ${ws ? ws.uri.fsPath : "(ไม่มีโฟลเดอร์เปิดอยู่)"}`);
    if (ws) projectDir = findProjectDir(ws.uri.fsPath);
    log(`findProjectDir → ${projectDir ?? "null (ไม่เจอใน ~/.claude/projects)"}`);

    if (!projectDir) {
      statusBar.text = "$(ctx-claude) —";
      statusBar.tooltip = "Context Window: ไม่พบ transcript ของโปรเจกต์นี้ใน ~/.claude/projects (เปิดโฟลเดอร์ที่เคยใช้ Claude Code)";
      return;
    }

    setupWatcher(context);
    refresh();
    log("activate() เสร็จ OK");
  } catch (err) {
    const m = err instanceof Error ? err.stack ?? err.message : String(err);
    log(`❌ activate error: ${m}`);
    statusBar.text = "$(error) err";
    statusBar.tooltip = `Context Window error:\n${m}`;
  }
}

function pickActiveSession(): string | null {
  if (!projectDir) return null;
  if (pinnedSession && activeSessionId) return activeSessionId;
  const sessions = listSessions(projectDir);
  return sessions.length ? sessions[0].sessionId : null;
}

function refresh() {
  if (!projectDir) return;
  activeSessionId = pickActiveSession();
  if (!activeSessionId) {
    statusBar.text = "$(ctx-claude) —";
    return;
  }
  const jsonl = path.join(projectDir, activeSessionId + ".jsonl");
  let report: SessionReport;
  try {
    report = buildReport(jsonl);
  } catch (err) {
    log(`❌ buildReport error (${jsonl}): ${err instanceof Error ? err.message : String(err)}`);
    statusBar.text = "$(ctx-claude) ?";
    return;
  }
  latestReport = report;
  log(`refresh: ${activeSessionId} → ${report.current.occupancy} / ${report.current.window} (${report.current.percent.toFixed(1)}%)`);

  const { percent, model, occupancy, window, estimated } = report.current;
  const shortModel = model.replace("claude-", "").replace(/-\d{8}$/, "");
  // estimated = เพิ่ง compact ยังไม่มีเทิร์นใหม่ → ค่าจาก compactMetadata.postTokens (ประมาณ)
  // แสดง ~ นำหน้าให้ user รู้ว่าไม่ใช่ค่าวัดจริงจากเทิร์น assistant
  const approx = estimated ? "~" : "";
  statusBar.text = `$(ctx-claude) ${approx}${percent.toFixed(0)}% · ${shortModel}`;
  statusBar.tooltip = new vscode.MarkdownString(
    `**${report.title || "Context Window Visibility"}**\n\n` +
      `- session: \`${activeSessionId}\`${pinnedSession ? " (pinned)" : ""}\n` +
      `- ${approx}${occupancy.toLocaleString()} / ${window.toLocaleString()} tokens (**${approx}${percent.toFixed(1)}%**)` +
      `${estimated ? " — _ค่าประมาณหลัง compact (ยังไม่มีเทิร์นใหม่)_" : ""}\n` +
      `- peak: ${report.peak.toLocaleString()}\n` +
      `- compactions: ${report.compactions.length}\n` +
      `- subagents: ${report.subagents.length}\n\n` +
      `_คลิกเพื่อเปิด panel_`,
  );
  statusBar.backgroundColor =
    percent >= 90
      ? new vscode.ThemeColor("statusBarItem.errorBackground")
      : percent >= 75
        ? new vscode.ThemeColor("statusBarItem.warningBackground")
        : undefined;

  if (currentPanel) currentPanel.webview.postMessage({ type: "report", report });
}

function setupWatcher(context: vscode.ExtensionContext) {
  if (!projectDir) return;
  const pattern = new vscode.RelativePattern(projectDir, "*.jsonl");
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  const onChange = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => refresh(), 400); // .jsonl เขียนถี่ → debounce
  };
  watcher.onDidChange(onChange);
  watcher.onDidCreate(onChange);
  context.subscriptions.push(watcher);
}

async function selectSession() {
  if (!projectDir) return;
  const sessions = listSessions(projectDir);
  const auto = {
    label: "$(sync) Auto (session ล่าสุดเสมอ)",
    description: "",
    sessionId: "__auto__",
  };
  const items = sessions.map((s, i) => ({
    label: (i === 0 ? "$(star-full) " : "") + (s.title || s.sessionId),
    description: new Date(s.mtime).toLocaleString(),
    detail: s.title ? `$(history) ${s.sessionId}` : undefined,
    sessionId: s.sessionId,
  }));
  const pick = await vscode.window.showQuickPick([auto, ...items], {
    placeHolder: "เลือก session ที่จะดู",
  });
  if (!pick) return;
  if (pick.sessionId === "__auto__") {
    pinnedSession = false;
  } else {
    pinnedSession = true;
    activeSessionId = pick.sessionId;
  }
  refresh();
}

function openPanel() {
  if (currentPanel) {
    currentPanel.reveal();
    return;
  }
  const mediaUri = vscode.Uri.joinPath(extensionUri, "media");
  currentPanel = vscode.window.createWebviewPanel(
    "contextWindow",
    "Context Window",
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [mediaUri], // webview เข้าถึงได้แค่ media/ (uplot + main.js/css)
    },
  );
  currentPanel.webview.html = buildPanelHtml(currentPanel.webview, mediaUri);
  currentPanel.onDidDispose(() => (currentPanel = undefined));
  // webview ขอ report เมื่อพร้อม (กัน race: html ยังโหลด script ไม่เสร็จตอนนี้)
  currentPanel.webview.onDidReceiveMessage((m) => {
    if (m?.type === "ready" && currentPanel && latestReport) {
      currentPanel.webview.postMessage({ type: "report", report: latestReport });
    }
  });
  if (latestReport) currentPanel.webview.postMessage({ type: "report", report: latestReport });
  else refresh();
}

// อ่าน media/panel.html แล้วแทน placeholder ของ uri/nonce/cspSource
// webview consume SessionReport ผ่าน postMessage เท่านั้น (ไม่อ่าน .jsonl เอง)
function buildPanelHtml(webview: vscode.Webview, mediaUri: vscode.Uri): string {
  const htmlPath = vscode.Uri.joinPath(mediaUri, "panel.html").fsPath;
  const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, file)).toString();
  const nonce = makeNonce();
  let html = fs.readFileSync(htmlPath, "utf8");
  const repl: Record<string, string> = {
    cspSource: webview.cspSource,
    nonce,
    uplotCss: uri("uPlot.min.css"),
    panelCss: uri("panel.css"),
    uplotJs: uri("uPlot.iife.min.js"),
    mainJs: uri("main.js"),
  };
  return html.replace(/\$\{(\w+)\}/g, (_m, key) => repl[key] ?? "");
}

function makeNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 32; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function deactivate() {
  if (debounce) clearTimeout(debounce);
}
