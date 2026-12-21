# Proposed v0.15 — build and runtime lifecycle

**Status: Draft proposal. This is not an approved v0.15 scope.**

## Context

The local viewer serves generated files from `dist/`. A TypeScript-only compile can replace
those files before the browser bundle is produced. If the bundle step then fails, starting
the viewer can expose a partial build and return 404s for UI modules. This happened during
the 2026-12-08 Chrome check. The complete production build succeeded on retry and the
workspace then loaded all 8 saved projects with an empty browser warning/error log.

The current scripts make the distinction explicit: `npm run build` creates artifacts;
`npm run dev` and `npm start` run the already-built viewer. Source changes require another
build. This prevents an automatic full build on every server start, but relies on the
developer to build before running after edits.

## Proposed objective

Make build output and viewer startup reliable and self-explanatory while keeping build and
run as separate actions.

## Candidate scope

- Keep one documented build command and one built-viewer start command.
- Ensure a failed build cannot silently leave a partial UI bundle that looks startable; either
  preserve the last successful output or make startup report the incomplete build clearly.
- Add a lightweight artifact/readiness check for the viewer bundle and its referenced chunks.
- Document the source-edit → build → start workflow and the recovery steps after a failed build.

## Candidate definition of done

- A clean checkout can install, build, and start the viewer using the documented commands.
- A failed browser-bundle step does not produce a misleading successful viewer startup.
- After a successful build, the viewer and its browser assets load without missing-module 404s.
- CLI commands continue to use the same built entry point and existing project data remains untouched.
- No new provider, storage layer, network service, or pipeline stage is added by this scope.

## Out of scope unless separately approved

Vector storage, additional search providers, richer approval controls, cloud hosting, and
changes to reasoning or production pipeline semantics.
