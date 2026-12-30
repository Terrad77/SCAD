import { build } from "esbuild"
import { copyFile, mkdir } from "node:fs/promises"
import { dirname, relative, resolve, sep } from "node:path"

export async function buildViewer(root, output, fontFiles) {
  const uiDir = resolve(output, "ui")
  for (const file of fontFiles) {
    const destination = resolve(uiDir, file)
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(resolve(root, "public", file), destination)
  }
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["./src/ui/viewer.ts"],
    outdir: uiDir,
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    metafile: true,
    define: { "process.env.NODE_ENV": '"production"' },
  })
  return [
    ...Object.keys(result.metafile.outputs).map((file) =>
      relative(uiDir, resolve(root, file)).split(sep).join("/"),
    ),
    ...fontFiles,
  ]
}
