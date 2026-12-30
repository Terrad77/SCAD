import { createHash } from "node:crypto"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

export const VIEWER_FONT_FILES = [
  "fonts/brandsans/BrandSans-Regular.woff2",
  "fonts/brandsans/BrandSans-Medium.woff2",
  "fonts/brandsans/OFL.txt",
  "fonts/roboto/Roboto-Cyrillic-Ext.woff2",
  "fonts/roboto/Roboto-Cyrillic.woff2",
  "fonts/roboto/Roboto-Latin-Ext.woff2",
  "fonts/roboto/Roboto-Latin.woff2",
  "fonts/roboto/OFL.txt",
] as const

const manifestName = "build-manifest.json"
const allowedFile =
  /^(?:viewer\.js|chunks\/[A-Za-z0-9_-]+\.js|fonts\/(?:brandsans|roboto)\/[A-Za-z0-9.-]+)$/
type Artifact = { path: string; bytes: number; digest: string }

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex")
}

export async function writeViewerManifest(uiDir: string, files: readonly string[]): Promise<void> {
  const paths = [...new Set(files)].sort()
  if (!paths.every((path) => allowedFile.test(path))) throw new Error("Unexpected viewer output")
  const artifacts: Artifact[] = []
  for (const path of paths) {
    const bytes = await readFile(join(uiDir, path))
    artifacts.push({ path, bytes: bytes.length, digest: digest(bytes) })
  }
  await writeFile(join(uiDir, manifestName), JSON.stringify({ version: 1, artifacts }, null, 2))
}

/** Check the bundle and every asset recorded by the completed build. */
export async function verifyViewerBuild(uiDir: string): Promise<void> {
  try {
    const manifest: unknown = JSON.parse(await readFile(join(uiDir, manifestName), "utf8"))
    if (
      !manifest ||
      typeof manifest !== "object" ||
      !("version" in manifest) ||
      manifest.version !== 1 ||
      !("artifacts" in manifest) ||
      !Array.isArray(manifest.artifacts)
    )
      throw new Error("invalid build manifest")
    const artifacts: unknown[] = manifest.artifacts
    const seen = new Set<string>()
    for (const item of artifacts) {
      if (
        !item ||
        typeof item !== "object" ||
        !("path" in item) ||
        typeof item.path !== "string" ||
        !allowedFile.test(item.path) ||
        seen.has(item.path) ||
        !("bytes" in item) ||
        typeof item.bytes !== "number" ||
        !("digest" in item) ||
        typeof item.digest !== "string"
      )
        throw new Error("invalid build artifact")
      seen.add(item.path)
      const bytes = await readFile(join(uiDir, item.path))
      if (bytes.length !== item.bytes || digest(bytes) !== item.digest)
        throw new Error(`changed build artifact ${item.path}`)
    }
    if (["viewer.js", ...VIEWER_FONT_FILES].some((path) => !seen.has(path)))
      throw new Error("missing required viewer assets")
  } catch (error) {
    throw new Error(
      `Viewer build is incomplete. Run npm run build. ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
