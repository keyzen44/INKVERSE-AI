# INKVERSE Originals — publication and verification report

**Status:** 10 complete original stories published in this workspace’s public Reader; 80 chapters; **84,070 words**. All chapters are between **1,000 and 1,128 words**, including the final chapters. The platform author is **INKVERSE Originals** (`inkverse-originals`). No manuscript is a draft. Existing user content was preserved.

## Story-by-story status

Publication means all 8 chapters are marked public and available without a schedule. Every cover is an original, genre-specific JPEG with manually typeset title/attribution, **1024 × 1536**; all covers were served successfully. DB means seeded into the workspace’s local `data/store.json`. Reader means all 8 chapter API endpoints passed and the story detail and final chapter were opened in the browser; the final chapter’s previous/next controls and ending were checked.

| Title | Genre | Chapters | Actual words | Publication | Cover | DB | Reader test |
| --- | --- | ---: | ---: | --- | --- | --- | --- |
| The Thirteenth Hour | Mystery / Supernatural Thriller | 8 | 8,458 | Public / Complete · 2026-12-23 | [JPEG](public/assets/originals/thirteenth-hour.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Kingdom That Forgot Its Name | Epic Fantasy | 8 | 8,611 | Public / Complete · 2026-12-22 | [JPEG](public/assets/originals/kingdom-forgot-name.jpg) · verified | Seeded | API 8/8; UI final passed |
| Letters From Tomorrow | Science Fiction / Mystery | 8 | 8,434 | Public / Complete · 2026-12-21 | [JPEG](public/assets/originals/letters-from-tomorrow.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Girl Who Collected Storms | Magical Realism / Adventure | 8 | 8,311 | Public / Complete · 2026-12-20 | [JPEG](public/assets/originals/girl-collected-storms.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Last Library on Earth | Post-Apocalyptic / Science Fiction | 8 | 8,379 | Public / Complete · 2026-12-19 | [JPEG](public/assets/originals/last-library-earth.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Silent Portrait | Gothic Mystery / Psychological Thriller | 8 | 8,411 | Public / Complete · 2026-12-18 | [JPEG](public/assets/originals/silent-portrait.jpg) · verified | Seeded | API 8/8; UI final passed |
| When the Stars Went Missing | Cosmic Fantasy / Adventure | 8 | 8,355 | Public / Complete · 2026-12-17 | [JPEG](public/assets/originals/stars-went-missing.jpg) · verified | Seeded | API 8/8; UI final passed |
| The City Beneath the Rain | Urban Fantasy / Mystery | 8 | 8,402 | Public / Complete · 2026-12-16 | [JPEG](public/assets/originals/city-beneath-rain.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Memory Merchant | Psychological Science Fiction | 8 | 8,438 | Public / Complete · 2026-12-15 | [JPEG](public/assets/originals/memory-merchant.jpg) · verified | Seeded | API 8/8; UI final passed |
| The Garden of Unfinished Dreams | Fantasy / Literary Fiction | 8 | 8,271 | Public / Complete · 2026-12-14 | [JPEG](public/assets/originals/garden-unfinished-dreams.jpg) · verified | Seeded | API 8/8; UI final passed |

### Exact chapter word counts

The numbers include chapter prose and supplemental scenes; headings and metadata are excluded. Counts were measured by the same loader used by publication and the Reader API.

| Title | Chapters 1–8, in order |
| --- | --- |
| The Thirteenth Hour | 1,035; 1,096; 1,069; 1,073; 1,102; 1,012; 1,029; 1,042 |
| The Kingdom That Forgot Its Name | 1,071; 1,098; 1,083; 1,083; 1,084; 1,077; 1,076; 1,039 |
| Letters From Tomorrow | 1,082; 1,078; 1,012; 1,041; 1,090; 1,083; 1,035; 1,013 |
| The Girl Who Collected Storms | 1,014; 1,003; 1,084; 1,000; 1,080; 1,053; 1,061; 1,016 |
| The Last Library on Earth | 1,012; 1,079; 1,076; 1,067; 1,053; 1,049; 1,039; 1,004 |
| The Silent Portrait | 1,009; 1,128; 1,027; 1,005; 1,084; 1,062; 1,055; 1,041 |
| When the Stars Went Missing | 1,014; 1,045; 1,002; 1,076; 1,095; 1,068; 1,020; 1,035 |
| The City Beneath the Rain | 1,034; 1,090; 1,016; 1,112; 1,069; 1,044; 1,029; 1,008 |
| The Memory Merchant | 1,059; 1,058; 1,085; 1,022; 1,080; 1,084; 1,040; 1,010 |
| The Garden of Unfinished Dreams | 1,035; 1,013; 1,001; 1,077; 1,054; 1,044; 1,040; 1,007 |

## Integration and verification

- The homepage includes the “Explore the INKVERSE Originals” section, featured carousel, genre/completion badges, cover gallery, filters, description modal and Read Now links.
- Explore Stories, Reader Dashboard, Public Library, genre search, author/title search, featured and recent sorting are integrated. Reader supports all chapters, previous/next, Start/Resume, bookmarks, reading progress, three themes and font sizing.
- Every title includes a synopsis, setting, public central conflict, and five detailed character profiles with public arcs and weaknesses. Full author-only development data, fears and secrets are excluded from the public Reader API.
- The reserved platform author is stored separately from login accounts. The 10 managed stories coexist with the existing `last-ember` project (11 novels total); collisions and user content are protected by the seeder.
- `npm run seed:originals`: 10 updated in the latest refresh; an immediate second run skipped all 10 without changes. `npm run validate:originals`: 10 complete originals, 84,070 words.
- `npm run typecheck`: passed. `npm test`: 35/35 passed. `npm run build`: passed.
- `npm run test:originals:ui`: 10 details and final chapters, 5 accessibility scans, 0 browser errors and 0 actionable warnings. It also verified progress for all 10, a bookmark, carousel, filters, modal, navigation, dashboard, themes and typography.
- `npm run test:ui`: 112 route reports, 120 accessibility scans, no layout issues, browser errors or actionable warnings. The known headless Chromium GPU `ReadPixels` performance diagnostic is excluded; other warnings remain failures. `git diff --check`: passed.

## Access and remaining scope

- The live preview is running on port **5173**. Homepage: `/#stories`; Reader: `/#reader`.
- Source manuscripts: `content/originals/`; supplemental scenes: `content/originals/scenes/` and `content/originals/interludes/`. Metadata and development records: `server/originals/catalog.js`.
- The local data file is intentionally Git-ignored; fresh instances auto-seed the originals from source. The repeatable command is `npm run seed:originals`.
- **Not performed:** external production deployment. The in-app image-generation provider remains unconfigured; all 10 requested cover assets are already included and verified. No manuscript, cover, database-seeding or Reader integration work remains incomplete.
