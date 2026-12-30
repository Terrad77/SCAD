import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { publishBuild } from "../src/build/publish.js"
import {
  VIEWER_FONT_FILES,
  verifyViewerBuild,
  writeViewerManifest,
} from "../src/build/viewer-artifacts.js"

const temporaryRoots: string[] = []

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "scad-build-test-"))
  temporaryRoots.push(root)
  return root
}

async function viewerFixture(): Promise<string> {
  const ui = join(await temporaryRoot(), "ui")
  const files = ["viewer.js", "chunks/panel-ABC.js", ...VIEWER_FONT_FILES]
  for (const file of files) {
    await mkdir(dirname(join(ui, file)), { recursive: true })
    await writeFile(join(ui, file), `fixture ${file}`)
  }
  await writeViewerManifest(ui, files)
  return ui
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

describe("viewer build readiness", () => {
  it("accepts a complete bundle and detects missing or changed output", async () => {
    const ui = await viewerFixture()
    await expect(verifyViewerBuild(ui)).resolves.toBeUndefined()
    await rm(join(ui, "chunks/panel-ABC.js"))
    await expect(verifyViewerBuild(ui)).rejects.toThrow("Run npm run build")
    await writeFile(join(ui, "chunks/panel-ABC.js"), "changed chunk")
    await expect(verifyViewerBuild(ui)).rejects.toThrow("changed build artifact")
  })

  it("reports missing manifests and required assets", async () => {
    const ui = await viewerFixture()
    await rm(join(ui, "build-manifest.json"))
    await expect(verifyViewerBuild(ui)).rejects.toThrow("Viewer build is incomplete")
    await writeViewerManifest(ui, ["viewer.js"])
    await expect(verifyViewerBuild(ui)).rejects.toThrow("missing required viewer assets")
  })
})

describe("publishing a build", () => {
  it("replaces the previous build after staging is ready", async () => {
    const root = await temporaryRoot()
    const staging = join(root, ".scad-build-new")
    const dist = join(root, "dist")
    await mkdir(staging)
    await mkdir(dist)
    await writeFile(join(staging, "version"), "new")
    await writeFile(join(dist, "version"), "old")
    await publishBuild(staging, dist)
    expect(await readFile(join(dist, "version"), "utf8")).toBe("new")
  })

  it("restores the previous build if promotion fails", async () => {
    const root = await temporaryRoot()
    const dist = join(root, "dist")
    await mkdir(dist)
    await writeFile(join(dist, "version"), "old")
    await expect(publishBuild(join(root, ".scad-build-missing"), dist)).rejects.toThrow()
    expect(await readFile(join(dist, "version"), "utf8")).toBe("old")
  })
})
