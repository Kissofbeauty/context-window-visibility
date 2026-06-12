import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export function projectsRoot(): string {
  return join(homedir(), ".claude", "projects");
}

// workspace path → project slug (กฎ Claude Code: แทน non-alphanumeric ด้วย '-')
// เช่น  c:\Users\User\WorkSpace\Project\Context-window-visibility
//   →   c--Users-User-WorkSpace-Project-Context-window-visibility
export function pathToSlug(p: string): string {
  return p.replace(/[^a-zA-Z0-9]/g, "-");
}

// หา project dir: ลอง slug ตรง ๆ ก่อน → fallback match แบบ case-insensitive
// (drive letter อาจต่าง case ระหว่างที่ VS Code ให้มา กับที่ Claude Code เขียนไว้)
export function findProjectDir(workspacePath: string): string | null {
  const root = projectsRoot();
  if (!existsSync(root)) return null;

  const slug = pathToSlug(workspacePath);
  const direct = join(root, slug);
  if (existsSync(direct)) return direct;

  const lower = slug.toLowerCase();
  for (const d of readdirSync(root)) {
    if (d.toLowerCase() === lower) return join(root, d);
  }
  return null;
}
