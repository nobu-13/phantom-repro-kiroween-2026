# Approved design references — provenance

These three images were approved by the human maintainer on 2026-11-07 as the authoritative visual references for
Phantom Studio. They are immutable: do not edit, overwrite, regenerate or re-encode them. Optimized application
derivatives belong in the application asset directory and must record the SHA-256 of the original they came from.

| File | SHA-256 | Size (px) | Bytes | Alpha | Role |
|---|---|---|---|---|---|
| `phantom-studio-approved.png` | `badf59d9208b6e859f7cc882118cb988aeec8fdb736497bc04275b78889c20ec` | 1672 × 941 | 1,943,384 | none (RGB) | Overall application reference: composition, navigation, panel placement, atmosphere, typography direction, palette, framing, lighting, hierarchy |
| `Phantom.png` | `b111af2ef1431a06bae71f05d371e85184882dba5a85a43b0ac6a722655385e2` | 1122 × 1402 | 1,357,392 | RGBA, transparent background | The Phantom character (Dracula-style spectre with bat wings, cape, small fangs, purple mist) |
| `Verification.png` | `58f2924b4327d441d623d9d97481a4ea64907c1d8b35c87a04a179db6f683f83` | 1122 × 1402 | 2,014,065 | RGBA, transparent background | The Verification PASS character (wizard Jack-o'-lantern with hat, staff, magic circle and a "PASS" banner) |

## Source and generation

All three files carry an embedded C2PA manifest that names the generator. This was read from the file metadata
only; the C2PA signature was not cryptographically verified.

| File | C2PA manifest | Software agent | Created (UTC) | Digital source type |
|---|---|---|---|---|
| `phantom-studio-approved.png` | `urn:c2pa:64a67043-8af4-4e7a-b0b3-b3c00779c210` | ChatGPT (`gpt-image`) | 2026-11-07T13:36:26Z | `trainedAlgorithmicMedia` |
| `Phantom.png` | `urn:c2pa:692d8169-457e-48f5-8cea-9395d3207cf7` | ChatGPT (`gpt-image`) | 2026-11-07T14:07:13Z | `trainedAlgorithmicMedia` |
| `Verification.png` | `urn:c2pa:e2036ba2-fbfd-4d3d-9d54-914be3f2546d` | ChatGPT (`gpt-image`) | 2026-11-07T14:07:11Z | `trainedAlgorithmicMedia` |

- Origin: AI-generated images created by the maintainer with ChatGPT, then reviewed and approved by the maintainer.
- Usage conditions of the generator's terms of service: **NOT_PROVEN** (not reviewed in this repository). They
  must be confirmed by the maintainer before public release.
- No third-party artwork, fonts or trademarks were intentionally included. Whether any generated element resembles
  existing third-party work has not been assessed (**NOT_PROVEN**).
- The composite reference contains the text "Kiroween 2026" in its navigation logo. Using that name inside the
  application is a separate decision.

## Inspection (read-only, 2026-11-07)

- Both character images decode as 8-bit RGBA with fully transparent corners and borders (maximum alpha on every
  image edge is 1 of 255). The character bodies are opaque (alpha 250–255). Soft glow and mist use partial alpha.
- Each character image was composited over the Phantom Studio background colour `#160B26` for review. No white
  halo or leftover background was visible along the outlines. Some partially transparent pixels are near-white
  (6,953 in `Phantom.png`, 17,005 in `Verification.png`); in the composite they belong to highlights, the jabot and
  the glow, not to a fringe. This was a visual check of one composite per image, not an exhaustive edge analysis.
- `Verification.png` contains success language as part of the artwork (the word "PASS" and green check marks). The
  application may show it only when the Verifier's report says PASS, and it must then also show `SYNTHETIC` /
  `NOT REAL_OS VERIFIED` where they apply. The artwork itself is never evidence of a verification result.

## Intended usage

- `Phantom.png` and `Verification.png`: the two character components of Phantom Studio. Derivatives (resized,
  re-compressed) are allowed; replacing the characters with other artwork needs a new human approval.
- `phantom-studio-approved.png`: design benchmark only. It must not be used as an application background with
  controls placed on top. Some text in the composite does not describe real data (for example
  `linux/amd64 (container)`, `status SUCCESS`, `trace.strace`); the application shows actual bundle data instead.

## Addition 2026-11-09: Verification FAIL artwork (UI-F01)

Approved by the human maintainer on 2026-11-09 as the authoritative visual asset for the Verifier FAIL state. The
three entries above are unchanged. The same immutability rules apply.

| File | SHA-256 | Size (px) | Bytes | Alpha | Role |
|---|---|---|---|---|---|
| `VerificationFail.png` | `2e0effcb88f9395a09ff217aeaff323839237d05415dfb87bf4c82c0aa89e53f` | 1024 × 1536 | 2,523,669 | RGBA channel present; edge transparency NOT_VERIFIED | The Verification FAIL character (bandaged little monster in tears, cross emblem, "FAIL" banner) |

- Source and C2PA manifest: NOT_VERIFIED (not read). Generator terms of use: NOT_PROVEN.
- The artwork contains failure language ("FAIL", a cross). The application may show it only when the Verifier's report
  says FAIL, together with `SYNTHETIC` / `NOT REAL_OS VERIFIED` where they apply, and never for REJECTED, UNVERIFIED or
  NOT_RUN. Requirements and acceptance criteria: `docs/design/core/ui-f01-verification-fail-artwork.md`.
- Its aspect ratio (2:3) differs from `Verification.png`; derivatives keep it and are never cropped.

## Addition (WP-5 Phase 0B): Verification NOT RUN, UNVERIFIED and REJECTED artwork (WP-5 HD-3)

Approved by the human maintainer as the authoritative visual assets for the NOT RUN, UNVERIFIED and REJECTED states of
the Verification panel (WP-5 Human Decision HD-3; recorded by the WP-5 Phase 0B instruction). The human decisions do not
state an approval date or identifier, so none is recorded here. All entries above are unchanged. The same immutability
rules apply.

| File | SHA-256 | Size (px) | Bytes | Alpha | Role |
|---|---|---|---|---|---|
| `VerificationNotrun.png` | `14919b432383a949a88d1f951fbb5506c220ace51292f0dc0953f35b4ea2b92a` | 1122 × 1402 | 2,368,268 | RGBA; transparent edges (see Inspection) | The Verification NOT RUN character (sleepy crowned ghost with headphones and an hourglass, crossed-out play emblem, "NOT RUN" banner) |
| `VerificationUNVERIFIED.png` | `6649fe5fb223847c1da749c0039798abd2aa54bd586d6c3d9cbe899134f5f3bc` | 1122 × 1402 | 2,427,904 | RGBA; transparent edges (see Inspection) | The Verification UNVERIFIED character (puzzled skeleton with a magnifying glass, documents marked with question marks, "UNVERIFIED" banner) |
| `VerificationRejected.png` | `be6101dd6a2925f1d99a5a58527eb3cc9f4a2e966351d0c651af3642f1c0283e` | 1122 × 1402 | 2,549,654 | RGBA; transparent edges (see Inspection) | The Verification REJECTED character (hooded reaper raising a hand before a chained, locked gate, no-entry emblem, "REJECTED" banner) |

### Source and generation

Read as text from the embedded C2PA (`caBX`) chunk only, the same read-only method as the 2026-11-07 entries (it
reproduces the recorded manifest and creation time of `Verification.png`). The C2PA signature and its certificate
chain were not cryptographically verified (NOT_VERIFIED).

| File | C2PA manifest | Software agent | Created (UTC) | Digital source type |
|---|---|---|---|---|
| `VerificationNotrun.png` | `urn:c2pa:2df2a8b3-c907-4430-9f5c-e1019073d217` | ChatGPT (`gpt-image`) | 2026-12-01T07:17:31Z | `trainedAlgorithmicMedia` |
| `VerificationUNVERIFIED.png` | `urn:c2pa:c7379ca9-d4c2-44e9-a516-f0a416946726` | ChatGPT (`gpt-image`) | 2026-12-01T07:27:32Z | `trainedAlgorithmicMedia` |
| `VerificationRejected.png` | `urn:c2pa:27f026b4-fad8-4409-849a-8ddd17276624` | ChatGPT (`gpt-image`) | 2026-12-01T07:32:20Z | `trainedAlgorithmicMedia` |

- Supplement to the 2026-11-09 `VerificationFail.png` entry (that entry is unchanged): read the same way, its C2PA
  manifest is `urn:c2pa:8ff907c2-dfac-48bf-ac25-43d746fdaaa6`, software agent ChatGPT (`gpt-image`), created 2026-11-09T23:17:00Z, digital source type
  `trainedAlgorithmicMedia`. Signature: NOT_VERIFIED.
- Generator terms of use: NOT_PROVEN. Resemblance to third-party work: NOT_PROVEN.

### Inspection (read-only)

- 8-bit RGBA. Maximum alpha on every image edge: 1, 2 and 4 of 255 (NOT RUN, UNVERIFIED, REJECTED). Fully transparent
  pixels: 29.3 %, 28.7 %, 22.4 %. No pixel has alpha 255; the opacity distribution of the bodies was not measured.
- Composite over the background colour `#160B26` for halo review: NOT_VERIFIED (a visual check by the human is pending).
- Each artwork contains its state word in a banner. That text is part of the artwork and is never evidence of a result.

### Usage conditions

- `VerificationNotrun.png`: only when no bundle is loaded in the session (NOT RUN). NOT RUN is not a Verifier verdict;
  the adjacent text says so.
- `VerificationUNVERIFIED.png`: only when the Verifier's overall verdict of a reader-accepted synthetic bundle is
  UNVERIFIED, shown with its reason codes. Never for FAIL.
- `VerificationRejected.png`: only when the reader refused the bundle (no verdict exists). Never for an internal error
  (for example `bundle_read_failed` or `ipc_failed`), an unknown verdict, PASS, FAIL, UNVERIFIED or NOT RUN.
- WP-5 uses byte-identical copies only (HD-B4). No derivative exists.
