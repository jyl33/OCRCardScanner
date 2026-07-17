# Accuracy test harnesses

Two harnesses live here, sharing the same sample photos / truth data / manifest
infrastructure, testing two different things:

1. **Phase 0 spike** (`SpikeHarness.tsx` / `runHarness.ts`) — historical. Measured raw OCR
   read quality plus a throwaway naive parser, before `engine/` existed, to decide whether
   on-device OCR was viable at all. Kept as-is for the record; not the harness to run now.
2. **Engine accuracy harness** (`EngineHarness.tsx` / `runEngineHarness.ts`) — current. Runs
   the real production pipeline (`engine/readCard.ts`: native Vision OCR + `normalize.ts`)
   against every sample and scores the actual `CardRecord` fields against known-correct
   answers. This is the one to use for bulk-testing accuracy on a larger photo set ahead of
   a beta — it exercises the same code path the shipped app uses, not a stand-in.

## What the engine harness measures

For each sample with a `truth.json` entry, it runs the full pipeline and compares every field
(`certNumber`, `grade`, `gradeLabel`, `year`, `brand`, `subject`, `cardNumber`, `variety`,
`qualifiers`) against the expected value — exact match for `certNumber`/`grade`/`year`,
loose match (case/spacing/punctuation-insensitive) for the free-text fields, same convention
`engine/__tests__/normalize.test.ts` uses. `grade` is compared with any trailing qualifier
suffix (`"6 (MC)"`) stripped first, since `qualifiers` is scored separately. It also reports
confidence stats (average, min/max, how many samples fell below 50%/80%) — useful for judging
how much manual correction a real batch would need.

## Adding a sample

Shared by both harnesses:

1. Drop a `.jpg` or `.png` photo of a PSA label into `spike/samples/` (not HEIC — Metro can't
   bundle it as an image asset). Name the file descriptively, e.g.
   `1990-red-label-griffey.jpg` — the filename (minus extension) becomes the sample id.
2. Add a matching entry to `spike/truth.json`, keyed by that same id:

   ```json
   {
     "1990-red-label-griffey": {
       "era": "1990s red label",
       "certNumber": "12345678",
       "grade": "9",
       "gradeLabel": "MINT",
       "year": "1990",
       "brand": "Topps",
       "subject": "Ken Griffey Jr.",
       "cardNumber": "336"
     }
   }
   ```

   `certNumber`, `grade`, `year`, `brand`, and `subject` are always scored. `gradeLabel`,
   `cardNumber`, `variety`, `qualifiers` are optional and scored if present. `gradeLabel` is
   the descriptive grade text on the label ("GEM MT", "NM-MT") — capture it separately from
   the numeric `grade`, since OCR can get one right and miss the other. `variety` is a
   catch-all for anything modifying the base card: insert/subset name ("Fireworks"), print-run
   suffix ("M/B"), or a printed error notation ("Black Box Over Error") — PSA doesn't separate
   these structurally on the label, so don't split them up yourself; put the label's wording
   in verbatim. `qualifiers` is a string array of grading qualifier codes (e.g. `["MC"]`) if
   the label has one. `cardNumber` can be alphanumeric (e.g. "FMEN") — never assume it's
   numeric. `era` is a freeform grouping label for spotting which label generations fail most.

3. Regenerate the manifest (Metro can't `require()` a dynamic path, so this list is generated):

   ```bash
   node spike/build-manifest.js
   ```

## Running

Native OCR means this has to run as the app, not in Jest — temporarily point `index.ts` at
the harness instead of the real app:

```ts
// index.ts
import { registerRootComponent } from "expo";
import { EngineHarness } from "./spike/EngineHarness";
registerRootComponent(EngineHarness);
```

```bash
npx expo run:ios
```

Shows a summary on screen (overall + by-era field accuracy, confidence stats, and every
failing/errored sample with expected-vs-actual) and writes the full per-image report to the
app's Documents directory as `engine-harness-report.json`. Swap `index.ts` back to `./App`
when done.

To pull the report file after a simulator run:

```bash
find ~/Library/Developer/CoreSimulator/Devices -name engine-harness-report.json -newermt '-10 minutes'
```

For a physical device, use the Files app (On My iPhone → PSA Slab Scanner) or Xcode's
Devices window to pull the container's Documents folder.
