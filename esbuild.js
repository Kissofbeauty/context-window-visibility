import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");

const ctx = await esbuild.context({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  format: "cjs", // VS Code extension host = CommonJS
  outfile: "dist/extension.cjs",
  external: ["vscode"], // 'vscode' module provided by host
  target: "node18",
  sourcemap: true,
  logLevel: "info",
});

if (watch) {
  await ctx.watch();
  console.log("esbuild: watching…");
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
