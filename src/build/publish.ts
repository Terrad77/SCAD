import { rename, rm } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"

function assertBuildDirectory(path: string, root: string): void {
  if (dirname(resolve(path)) !== resolve(root) || !basename(path).startsWith(".scad-build-"))
    throw new Error(`Unexpected build directory: ${path}`)
}

export async function removeBuildDirectory(path: string, root: string): Promise<void> {
  assertBuildDirectory(path, root)
  await rm(path, { recursive: true, force: true })
}

/** Promote only a fully prepared build and restore the old one if promotion fails. */
export async function publishBuild(staging: string, destination: string): Promise<void> {
  const root = dirname(resolve(destination))
  assertBuildDirectory(staging, root)
  if (resolve(destination) !== join(root, "dist")) throw new Error("Unexpected build destination")
  const backup = `${staging}-previous`
  let saved = false
  try {
    await rename(destination, backup)
    saved = true
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error
  }
  try {
    await rename(staging, destination)
  } catch (error) {
    if (saved) {
      try {
        await rename(backup, destination)
      } catch (restoreError) {
        throw new AggregateError([error, restoreError], `Restore the previous build from ${backup}`)
      }
    }
    throw error
  }
  if (saved) {
    try {
      await removeBuildDirectory(backup, root)
    } catch {
      console.warn(`[scad] Previous build remains at ${backup}`)
    }
  }
}
