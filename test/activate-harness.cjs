// P2 validation — mock 'vscode' แล้วรัน activate() กับโปรเจกต์จริง (ไม่ต้อง F5)
const Module = require("module");
const orig = Module._load;

const statusItem = { text: "", tooltip: "", command: "", backgroundColor: undefined, show() {}, hide() {}, dispose() {} };
let registered = [];

const vscodeStub = {
  StatusBarAlignment: { Right: 2, Left: 1 },
  ViewColumn: { Beside: 2 },
  ThemeColor: class { constructor(id) { this.id = id; } },
  MarkdownString: class { constructor(v) { this.value = v; } },
  RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
  window: {
    createOutputChannel: () => ({ appendLine() {}, append() {}, show() {}, dispose() {} }),
    createStatusBarItem: () => statusItem,
    createWebviewPanel: () => ({ webview: { postMessage() {}, set html(v) {}, }, reveal() {}, onDidDispose() {} }),
    showQuickPick: async () => undefined,
  },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: "c:\\Users\\User\\WorkSpace\\Project\\Context-window-visibility" } }],
    createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, dispose() {} }),
  },
  commands: { registerCommand: (id) => { registered.push(id); return { dispose() {} }; } },
};

Module._load = function (req, ...rest) {
  return req === "vscode" ? vscodeStub : orig.call(this, req, ...rest);
};

const ext = require("../dist/extension.cjs");
const ctx = { subscriptions: [] };
ext.activate(ctx);

console.log("commands registered:", registered.join(", "));
console.log("status bar text :", statusItem.text);
console.log("tooltip         :", (statusItem.tooltip.value || statusItem.tooltip || "").split("\n")[0]);

const ok =
  statusItem.text.includes("$(ctx-claude)") &&
  /\d/.test(statusItem.text) &&
  registered.includes("contextWindow.openPanel") &&
  registered.includes("contextWindow.selectSession");
console.log(ok ? "\n✅ P2 activate OK — status bar มีค่า % + commands ลงทะเบียนครบ" : "\n❌ P2 FAIL");
process.exit(ok ? 0 : 1);
