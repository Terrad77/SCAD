import { spawn } from "node:child_process"
import { mkdtemp, open, rm } from "node:fs/promises"
import { createRequire } from "node:module"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL, URL } from "node:url"
import process from "node:process"
import console from "node:console"
import { buildViewer } from "./build-ui.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const require = createRequire(import.meta.url)
const lockPath = join(root, ".scad-build.lock")

async function removeStaging(staging, removeBuildDirectory) {
  if (removeBuildDirectory) return removeBuildDirectory(staging, root)
  if (dirname(resolve(staging)) !== resolve(root) || !basename(staging).startsWith(".scad-build-"))
    throw new Error(`Unexpected build directory: ${staging}`)
  await rm(staging, { recursive: true, force: true })
}

function compileTypescript(output) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.json", "--outDir", output],
      { cwd: root, stdio: "inherit" },
    )
    child.once("error", reject)
    child.once("exit", (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`TypeScript compilation failed (${signal ?? code})`))
    })
  })
}

async function main() {
  let lock
  try {
    lock = await open(lockPath, "wx")
  } catch (error) {
    if (error.code === "EEXIST")
      throw new Error("A build is running or was interrupted. See README.md for recovery.")
    throw error
  }
  let staging
  let removeBuildDirectory
  try {
    await lock.writeFile(String(process.pid))
    staging = await mkdtemp(join(root, ".scad-build-"))
    await compileTypescript(staging)
    const artifacts = await import(pathToFileURL(join(staging, "build/viewer-artifacts.js")).href)
    const publishing = await import(pathToFileURL(join(staging, "build/publish.js")).href)
    removeBuildDirectory = publishing.removeBuildDirectory
    const files = await buildViewer(root, staging, artifacts.VIEWER_FONT_FILES)
    await artifacts.writeViewerManifest(join(staging, "ui"), files)
    await artifacts.verifyViewerBuild(join(staging, "ui"))
    await publishing.publishBuild(staging, join(root, "dist"))
    console.log("[scad] Build ready in dist/")
  } finally {
    // Compilation can fail before the publishing module exists.
    try {
      if (staging) await removeStaging(staging, removeBuildDirectory)
    } finally {
      await lock.close()
      await rm(lockPath, { force: true })
    }
  }
}

main().catch((error) => {
  console.error(`[scad] Build failed: ${error.message}`)
  process.exitCode = 1
})
