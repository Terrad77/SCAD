# BrandSans web assets

SCAD bundles the BrandSans 1.200 Regular (400) and Medium (500) WOFF2 files in this
directory. These are the maintained webfont assets for the local viewer. Keep `OFL.txt`
with the redistributed fonts. The full font source project and its standalone demo are
intentionally excluded from this repository.

`npm run build` copies only these two WOFF2 files and the license into
`dist/ui/fonts/brandsans/`. The local viewer exposes the exact allowlisted
`/fonts/brandsans/` URLs; this is a custom Node viewer, not Vite's automatic public
directory. No CDN or remote font service is used.

Both weights use font-display: swap and no synthesized bold/italic. Latin,
Russian/Ukrainian/Belarusian letters and supported punctuation/currency symbols
use BrandSans (321 codepoints, including 76 Cyrillic letters and the numero sign).
The full Unicode Cyrillic block is not covered; unsupported scripts and combining
marks use the system fallback. Code and identifiers stay monospaced. This does
not change the English interface language.

When updating the webfont assets, replace the WOFF2 files and license here, rebuild,
and repeat browser reflow/load/fallback checks.
