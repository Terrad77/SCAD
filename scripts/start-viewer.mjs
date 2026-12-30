import { access } from "node:fs/promises"
import { fileURLToPath, URL } from "node:url"
import process from "node:process"
import console from "node:console"

const entry = new URL("../dist/cli/bin.js", import.meta.url)
try {
  await Promise.all([
    access(entry),
    access(new URL("../dist/build/viewer-artifacts.js", import.meta.url)),
    access(new URL("../dist/ui/build-manifest.json", import.meta.url)),
  ])
} catch {
  console.error("[scad] Viewer build not found. Run npm run build first.")
  process.exitCode = 1
}
if (!process.exitCode) {
  process.argv.splice(1, 1, fileURLToPath(entry), "viewer")
  await import(entry.href)
}
