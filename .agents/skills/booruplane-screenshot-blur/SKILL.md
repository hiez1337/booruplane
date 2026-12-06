---
name: booruplane-screenshot-blur
description: >-
  Update or selectively blur BooruPlane showcase screenshots in docs/screenshots/ cleanly without dark border bleed, corrupted selection checkboxes, or unapproved redactions. Use when refreshing README screenshots, matching annotated crop selections, or applying soft localized Gaussian blur.
---

# BooruPlane Screenshot Selective Blur

Apply clean, artifact-free redactions to `docs/screenshots/` assets while keeping UI chrome, card borders, badges, and selection checkboxes razor-sharp.

## Steps

1. **Present unblurred candidates first (for new captures)**: Stage live unblurred screenshots (redacting only personal account IDs, API keys, and Windows usernames) and ask the user which cards or regions to blur before editing `docs/screenshots/`.
2. **Locate user-annotated crop selections**: When the user comments on an image with an attached crop (`step_*_media_*.png`), find exact pixel coordinates via coarse-to-fine numpy RGB MSE template matching (`step=4` coarse scan, then `±6px` pixel-exact refinement against `docs/screenshots/<target>.png`).
3. **Isolate card interiors before blurring**:
   - Measure card outer border coordinates (`[22, 22, 23]` border against `#08080a` `[8, 8, 10]` background).
   - Crop strictly the **interior** `[x0 + 1, y0 + 1, x1, y1]` prior to `ImageFilter.GaussianBlur(...)` so the dark background gutter or neighboring cards never bleed inside.
4. **Apply the requested blur style**:
   - **Full-card blur** (e.g., `favorites.png`, col 2 row 1 of `feed-newest.png`): use `GaussianBlur(radius=24)` pasted through a rounded interior mask (`radius=12..15`).
   - **Soft partial-region blur** (targeted anatomy/regions inside a card): run `GaussianBlur(radius=14)` on the isolated card interior crop, build an `"L"` mask with slightly padded ellipses (`+2..4px` over matched crop bounds), feather the mask with `GaussianBlur(radius=8)`, and paste back onto the original image.
   - **Preserve multi-select checkboxes**: If a blurred card has an interactive checkbox overlay (such as `favorites.png`), composite a crisp CSS-matched `20×20` box (`rounded_rectangle([x0 + 9, y0 + 9, x0 + 28, y0 + 28], radius=5, fill=(0, 0, 0, 153), outline=(255, 255, 255, 102), width=1)`) via `Image.alpha_composite`.
5. **Verify visually & check invariants**:
   - Save a side-by-side before/after card crop in `scratch/` and inspect it visually with `read_file` before overwriting `docs/screenshots/<file>.png`, then delete the temporary scratch preview.
   - Run `node scripts/check_invariants.mjs` (skip redundant Rust rebuilds when only screenshots/docs change).
   - Note that GitHub's README image proxy (`camo.githubusercontent.com`) can briefly cache old thumbnails even after `main` blob SHA updates.
