# GTNH releases, downloads, Java, translations, CI limits, Mojang, licensing

Checked: 2026-12-20. Everything below was fetched or HEAD-requested on that date unless it is marked (unverified).
GitHub content was read through the GitHub MCP tools. Web pages were read with the scraping fetch tool, and HEAD requests were plain `curl -I`.
Two sub-agents were used. One paged every release and tag of GT-New-Horizons-Modpack: 876 releases over 9 pages and about 1180 tags over 12 pages. The other collected the GitHub Actions limits from docs.github.com. Their results are merged below and labelled where they matter.

---

## 0. Key findings (read this first)

- **The machine-readable index exists:** `https://www.gtnewhorizons.com/versions.json` (HTTP 200, 46,531 bytes, `application/json`).
  - Its source is `public/versions.json` in `GTNewHorizons/GTNewHorizons.github.io`, the Astro site.
  - It lists 44 entries from 2.4.0 to 2.9.3, with release date, type, `maxJavaVersion` and every download URL.
  - Of its 228 URLs, 223 HEAD 200. The 5 failures are all `2.5.0-RC1`, which is a typo in the JSON; the real files are named `2.5.0-RC-1`.
- **Your guessed URLs 404 because 2.9.x uses the suffix `Java_17-26`, not `17-25`.** The correct 2.9.3 URLs are:
  - `https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_17-26.zip` (200, 572,786,303 B)
  - `https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_17-26.zip` (200, 754,596,395 B)
- **The "nightlies" on GT-New-Horizons-Modpack releases are config-only zips, not playable packs.**
  - Every tag push runs `.github/workflows/release-tags.yml`. It zips the repo, meaning config, scripts and quests, as `release/<tag>.zip` and releases it under that tag.
  - Full daily packs live in `GTNewHorizons/GTNH-Daily-Builds` releases. That is a rolling set, with 19 releases on 2026-12-20, the newest `daily-2026-12-20+905`.
- **Pre-2.4.0 packs are not on downloads.gtnewhorizons.com.** Every probed pattern for 2.0.9.5 to 2.3.8 returned 404.
  - Those versions can only be rebuilt from DreamAssemblerXXL manifests. These go back to 2.1.2.0 in `releases/manifests/old/` at commit `fb179da7`, before the "Spring Cleanup (#334)" on 2026-11-22.
- **Upstream already runs exactly this kind of CI:** `GTNewHorizons/DreamAssemblerXXL/.github/workflows/modpack-test.yml`.
  - It boots the server and a headless Prism client on `ubuntu-24.04` GitHub-hosted runners, for Java 26 and Java 8.
  - It uses Xvfb, `prism-bootstrap`, HeadlessNH, HorizonQA, RCON and async-profiler.
  - It also uploads the generated `GregTech.lang` as an artifact. See §2.6.
- **The pack licence is not LGPL.** The `LICENSE` of GT-New-Horizons-Modpack is **CC BY-NC-SA 4.0**; GitHub shows "Other / NOASSERTION". The GregTech code (GT5-Unofficial) is LGPL-3.0. See §7.

---

## 1. Complete list of GTNH releases

### 1.1 Which source is authoritative

| Source | What it covers | Use it for |
|---|---|---|
| `https://www.gtnewhorizons.com/versions.json`, the site data behind `https://www.gtnewhorizons.com/version-history/` | 2.4.0 to 2.9.3, plus "April fools 2025": 44 entries, stable, beta and RC, each with date, `maxJavaVersion` and all download URLs | **The authoritative list of downloadable packs.** It is what the official Downloads and Version History pages render. |
| `GTNewHorizons/GT-New-Horizons-Modpack` tags and releases | Every config version from 1.0.6.0 onward, plus about 771 nightlies | Config/quest sources per version, and dates for versions before 2.4.0. A release asset here is only the config zip `<tag>.zip`. |
| `GTNewHorizons/DreamAssemblerXXL` `releases/manifests/<ver>.json` | The exact mod list and versions per pack, with `"config": "<modpack tag>"` | Reproducing or assembling a pack, and diffing mod versions. The current tree holds 2.8.4 to 2.9.3; older manifests are in history (see §2.5). |
| `DreamAssemblerXXL/gtnh-modpack.json` | The current `releases` array: `2.8.4, 2.9.0, 2.9.0-RC-1, 2.9.0-RC-2, 2.9.0-RC-2-CF, 2.9.0-beta-1..3, 2.9.1, 2.9.2, 2.9.3, daily, experimental, previous_daily, previous_experimental` | The packaging rules: server, client and Java-8/Java-9 exclusions. |
| Wiki (`wiki.gtnewhorizons.com`) | Changelog pages such as `Changelog_2.3.0`, `Version_2.x`, `Release_Stability` (2.4.0 to 2.9.1), and `Dev_Builds` | Prose context only. It is not a version index. |

Caveat: on GitHub every release, including RCs and betas, has `prerelease=false` (seen on page 1 by the sub-agent; for every row in the §1.3 table the type was inferred from the tag name). So the type must come from the tag name or from versions.json `title`.

### 1.2 Downloadable releases (versions.json), with HEAD-verified sizes

The sizes are `content-length` values from HEAD requests on 2026-12-20, in MB (10^6). The date column is the website `releaseDate`. The GitHub release `published_at` is sometimes one day earlier in UTC: 2.9.0-RC-1, 2.9.0-beta-1, 2.8.3, 2.8.1, 2.8.0-rc-2 and 2.8.0-beta-1.

| Version | Type (site) | Date (site) | Java 17+ range | Server 17+ MB | Server 8 MB | Prism 17+ MB | Prism 8 MB | Vanilla client 8 MB | HEAD (all variants) |
|---|---|---|---|---|---|---|---|---|---|
| 2.9.3 | Stable release | 2026/12/13 | 17-26 | 573 | 557 | 755 | 739 | 738 | all 200 |
| 2.9.2 | Stable release | 2026/11/25 | 17-26 | 572 | 557 | 754 | 738 | 737 | all 200 |
| 2.9.1 | Stable release | 2026/11/21 | 17-26 | 572 | 557 | 753 | 738 | 737 | all 200 |
| 2.9.0 | Stable release | 2026/10/31 | 17-26 | 568 | 553 | 748 | 732 | 731 | all 200 |
| 2.9.0-RC-2 | Beta release | 2026/10/04 | 17-26 | 553 | 538 | 729 | 714 | 713 | all 200 |
| 2.9.0-RC-1 | Beta release | 2026/09/25 | 17-26 | 552 | 537 | 727 | 712 | 711 | all 200 |
| 2.9.0-beta-3 | Beta release | 2026/09/06 | 17-26 | 551 | 536 | 720 | 704 | 703 | all 200 |
| 2.9.0-beta-2 | Beta release | 2026/07/05 | 17-25 | 514 | 498 | 680 | 665 | 664 | all 200 |
| 2.9.0-beta-1 | Beta release | 2026/06/08 | 17-25 | 511 | 496 | 714 | 699 | 698 | all 200 |
| 2.8.4 | Stable release | 2025/12/23 | 17-25 | 441 | 424 | 596 | 578 | 577 | all 200 |
| 2.8.3 | Stable release | 2025/12/12 | 17-25 | 441 | 424 | 596 | 578 | 577 | all 200 |
| 2.8.2 | Stable release | 2025/12/07 | 17-25 | 441 | 424 | 596 | 578 | 577 | all 200 |
| 2.8.1 | Stable release | 2025/10/20 | 17-25 | 444 | 427 | 598 | 581 | 580 | all 200 |
| 2.8.0 | Stable release | 2025/09/27 | 17-25 | 444 | 427 | 598 | 581 | 580 | all 200 |
| 2.8.0-rc-2 | Beta release | 2025/09/25 | 17-25 | 444 | 427 | 598 | 581 | 580 | all 200 |
| 2.8.0-rc-1 | Beta release | 2025/09/21 | 17-24 | 444 | 426 | 598 | 580 | 579 | all 200 |
| 2.8.0-beta-4 | Beta release | 2025/09/07 | 17-21 | 443 | 425 | 596 | 579 | 578 | all 200 |
| 2.8.0-beta-3 | Beta release | 2025/08/31 | 17-21 | 443 | 425 | 596 | 579 | 578 | all 200 |
| 2.8.0-beta-2 | Beta release | 2025/07/27 | 17-21 | 446 | 428 | 599 | 582 | 580 | all 200 |
| 2.8.0-beta-1 | Beta release | 2025/07/15 | 17-21 | 449 | 432 | 602 | 585 | 584 | all 200 |
| 2.7.4 | Stable release | 2025/04/13 | 17-21 | 443 | 425 | 526 | 509 | 508 | all 200 |
| April fools 2025 | Stable release | 2025/04/01 | 17-21 | 446 | 429 | 530 | 512 | 511 | all 200 |
| 2.7.3 | Stable release | 2025/03/02 | 17-21 | 443 | 425 | 526 | 509 | 508 | all 200 |
| 2.7.2 | Stable release | 2024/12/31 | 17-21 | 443 | 425 | 526 | 509 | 508 | all 200 |
| 2.7.1 | Stable release | 2024/12/20 | 17-21 | 443 | 425 | 526 | 509 | 508 | all 200 |
| 2.7.0 | Stable release | 2024/12/08 | 17-21 | 443 | 425 | 524 | 507 | 506 | all 200 |
| 2.7.0-RC-3 | Beta release | 2024/12/05 | 17-21 | 443 | 425 | 524 | 507 | 506 | all 200 |
| 2.7.0-RC-2 | Beta release | 2024/12/01 | 17-21 | 443 | 425 | 506 | 489 | 488 | all 200 |
| 2.7.0-RC-1 | Beta release | 2024/11/26 | 17-21 | 442 | 425 | 494 | 477 | 476 | all 200 |
| 2.7.0-beta-4 | Beta release | 2024/11/18 | 17-21 | 442 | 425 | 494 | 477 | 476 | all 200 |
| 2.7.0-beta-3 | Beta release | 2024/10/21 | 17-21 | 442 | 425 | 494 | 477 | 476 | all 200 |
| 2.7.0-beta-2 | Beta release | 2024/09/29 | 17-21 | 452 | 434 | 504 | 486 | 485 | all 200 |
| 2.7.0-beta-1 | Beta release | 2024/09/21 | 17-21 | 432 | 414 | 499 | 481 | 480 | all 200 |
| 2.6.1 | Stable release | 2024/05/21 | 17-21 | 413 | 398 | 469 | 454 | 454 | all 200 |
| 2.6.0 | Stable release | 2024/04/28 | 17-21 | 412 | 399 | 467 | 455 | 455 | all 200 |
| 2.6.0-beta-3 | Beta release | 2024/04/09 | 17-21 | 411 | 399 | 465 | 453 | 452 | all 200 |
| 2.6.0-beta-2 | Beta release | 2024/04/02 | 17-21 | 411 | 399 | 465 | 453 | 452 | all 200 |
| 2.6.0-beta-1 | Beta release | 2024/03/23 | 17-21 | 411 | 399 | 475 | 462 | 462 | all 200 |
| 2.5.1 | Stable release | 2023/12/20 | 17-21 | 375 | 370 | 407 | 403 | 403 | all 200 |
| 2.5.0 | Stable release | 2023/12/17 | 17-21 | 374 | 368 | 405 | 402 | 401 | all 200 |
| 2.5.0-RC1 (files: 2.5.0-RC-1) | Beta release | 2023/12/14 | 17-21 | 374 | 368 | - | 400 | 400 | JSON URLs 404; RC-1 names 200 |
| 2.5.0-beta-1 | Beta release | 2023/12/09 | 17-20 | 374 | 368 | 404 | 400 | 400 | all 200 |
| 2.4.1 | Beta release | 2023/09/25 | 17-20 | 373 | 368 | 403 | 400 | 399 | all 200 |
| 2.4.0 | Stable release | 2023/09/03 | 17-20 | 373 | 368 | 404 | 400 | 400 | all 200 |

Full URL list (as published in versions.json; HEAD status in brackets):

```text
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.9.3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/GT_New_Horizons_2.9.3.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.2_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.2_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.9.2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/GT_New_Horizons_2.9.2.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.1_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.1_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.9.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/GT_New_Horizons_2.9.1.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.0_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.9.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.0_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.9.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.9.0_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/GT_New_Horizons_2.9.0.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-RC-2_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-RC-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-RC-2_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-RC-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.9.0-RC-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/betas/GT_New_Horizons_2.9.0-RC-2.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-RC-1_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-RC-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-RC-1_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-RC-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.9.0-RC-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/betas/GT_New_Horizons_2.9.0-RC-1.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-3_Server_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-3_Java_17-26.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.9.0-beta-3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/betas/GT_New_Horizons_2.9.0-beta-3.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-2_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-2_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.9.0-beta-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Mobile/betas/GT_New_Horizons_2.9.0-beta-2.mrpack
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-1_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.9.0-beta-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-1_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.9.0-beta-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.9.0-beta-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.4_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.4_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.4_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.4_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.8.4_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.3_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.3_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.8.3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.2_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.2_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.8.2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.1_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.1_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.8.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.0_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.8.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.0_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.8.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.8.0_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-rc-2_Server_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-rc-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-rc-2_Java_17-25.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-rc-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-rc-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-rc-1_Server_Java_17-24.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-rc-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-rc-1_Java_17-24.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-rc-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-rc-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-4_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-4_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-4_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-4_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-beta-4_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-3_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-3_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-beta-3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-2_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-2_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-beta-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.8.0-beta-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.8.0-beta-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.8.0-beta-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.4_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.4_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.4_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.4_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.7.4_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_Aprils_Fool_2025_Edition_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_Aprils_Fool_2025_Edition_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_Aprils_Fool_2025_Edition_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_Aprils_Fool_2025_Edition_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_Aprils_Fool_2025_Edition_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.3_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.3_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.7.3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.2_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.2_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.7.2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.7.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.0_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.7.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.0_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.7.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.7.0_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-3_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-3_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-RC-3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-2_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-2_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-RC-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-RC-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-RC-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-RC-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-4_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-4_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-4_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-4_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-beta-4_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-3_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-3_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-beta-3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-2_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-2_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-beta-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.7.0-beta-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.7.0-beta-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.7.0-beta-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.6.1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.6.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.6.1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.6.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.6.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.6.0_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.6.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.6.0_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.6.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.6.0_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-3_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-3_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-3_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-3_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.6.0-beta-3_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-2_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-2_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-2_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-2_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.6.0-beta-2_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.6.0-beta-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.6.0-beta-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.6.0-beta-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.5.1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.5.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.5.1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.5.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.5.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.5.0_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.5.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.5.0_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.5.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.5.0_Client_Java_8.zip
[404] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-RC1_Server_Java_17-21.zip
[404] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-RC1_Server_Java_8.zip
[404] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC1_Java_17-21.zip
[404] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC1_Java_8.zip
[404] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.5.0-RC1_Client_Java_8.zip
# corrected 2.5.0-RC-1 names (HEAD 200):
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-RC-1_Server_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-RC-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC-1_Java_17-21.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.5.0-RC-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-beta-1_Server_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.5.0-beta-1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-beta-1_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-beta-1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.5.0-beta-1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.4.1_Server_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/betas/GT_New_Horizons_2.4.1_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.4.1_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/betas/GT_New_Horizons_2.4.1_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/betas/GT_New_Horizons_2.4.1_Client_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.4.0_Server_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/ServerPacks/GT_New_Horizons_2.4.0_Server_Java_8.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.4.0_Java_17-20.zip
[200] https://downloads.gtnewhorizons.com/Multi_mc_downloads/GT_New_Horizons_2.4.0_Java_8.zip
[200] https://downloads.gtnewhorizons.com/ClientPacks/GT_New_Horizons_2.4.0_Client_Java_8.zip
```

Notes on the table:
- `2.5.0-RC1`: the versions.json URLs 404. The working files use `2.5.0-RC-1`. All 5 were verified 200:
  - `.../Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC-1_Java_17-21.zip`
  - `.../Multi_mc_downloads/betas/GT_New_Horizons_2.5.0-RC-1_Java_8.zip` (400,323,118 B)
  - `.../ServerPacks/betas/GT_New_Horizons_2.5.0-RC-1_Server_Java_8.zip` (368,257,944 B)
  - `.../ServerPacks/betas/GT_New_Horizons_2.5.0-RC-1_Server_Java_17-21.zip` (373,628,184 B)
  - `.../ClientPacks/betas/GT_New_Horizons_2.5.0-RC-1_Client_Java_8.zip` (399,975,915 B)
- `2.4.1` is a "stable" tag on GitHub, but the site labels it "Beta release". Its files live in `betas/`.
- `April fools 2025` is a site-only entry. It has no GitHub tag; its files use the version token `Aprils_Fool_2025_Edition`.
- Mobile `.mrpack` files exist from 2.9.0-beta-2 onward. `Mobile/GT_New_Horizons_2.9.0-beta-1.mrpack` and `Mobile/betas/...beta-1.mrpack` both return 404.

### 1.3 Releases before 2.4.0 (GitHub only, no official pack download)

These were collected by the sub-agent from GitHub releases. The `published_at` is in UTC.

| Tag | GitHub release published_at | Type |
|---|---|---|
| 2.4.0-RC2 | 2023-09-01T05:55:40Z | RC |
| 2.4.0-RC1 | 2023-08-28T19:23:49Z | RC |
| 2.3.7 | 2023-08-19T11:15:08Z | stable |
| 2.3.6 | 2023-08-05T11:04:20Z | stable |
| 2.3.5 | 2023-07-23T10:45:35Z | stable |
| 2.3.4 | 2023-06-11T12:35:22Z | stable |
| 2.3.3 | 2023-04-23T11:11:45Z | stable |
| 2.3.2 | 2023-03-26T14:00:39Z | stable |
| 2.3.1 | 2023-03-19T12:41:43Z | stable |
| 2.3.0 | 2023-03-11T08:39:47Z | stable (first with lwjgl3ify / Java 17+) |
| 2.3.0-RC4 / RC3 / RC2 / RC1 | 2023-03-10 / 03-06 / 03-03 / 03-01 | RC |
| 2.2.10 | 2023-02-17T21:50:44Z | stable |
| 2.2.9 | 2023-02-12T18:50:19Z | stable |
| 2.2.8 | 2022-12-24T00:03:09Z | stable |
| 2.2.7 | 2022-12-11T18:53:04Z | stable |
| 2.2.6 | 2022-12-10T12:33:18Z | stable |
| 2.2.5 | 2022-10-13T07:57:48Z | stable |
| 2.2.4 | 2022-10-09T11:22:11Z | stable |
| 2.2.3 | 2022-10-07T21:10:06Z | stable |
| 2.2.2 | 2022-10-06T09:06:44Z | stable |
| 2.2.1 | 2022-10-05T17:39:39Z | stable |
| 2.2.0.1 | 2022-10-03T10:57:51Z | stable |
| 2.2.0.0 | 2022-09-27T14:03:51Z | stable |
| 2.2.0.0-RC-4 / RC-3 / RC-2 / RC-1 | 2022-09-24 / 09-18 / 09-10 / 09-06 | RC |
| 2.1.2.4-10 … 2.1.2.4-29-pre | 2022-06-15 … 2022-08-28 | dev/pre series |
| 2.1.2.3qf-test | 2022-03-13T19:31:38Z | test (oldest GitHub *release*) |

- **Tag-only versions, with no GitHub release.** The dates are annotated-tag tagger dates from `get_tag` and exist only where the sub-agent fetched them. The rest can be had with `get_tag`.
  - 2.1.2.3 (2022-03-03)
  - 2.1.2.2 (2022-01-22)
  - 2.1.2.0 (2021-12-13)
  - 2.1.1.0 (2021-06-21)
  - 2.1.0.0 (2020-12-23)
  - 2.0.9.5 (2020-12-05)
  - 2.0.0.0 (2017-09-10)
  - The many 2.0.x and 1.x tags exist but were not dated.
- There is no 2.3.8 or 2.2.11 stable; only nightlies exist for those numbers.
- Tag spelling is inconsistent: `2.4.0-RC1`, `2.5.0-RC1`, `2.8.0-rc-1` and `2.9.0-RC-1`. The re-cut `2.6.0-beta-1-2` exists on GitHub but not on the site.
- There are typo tags: `2.7.0-nightlies-2024-09-19`, `2.3.4-nihghtly-2023-06-05` and `2.9.0-experiemental-2025-10-01`. A filter on the substring `nightly` will miss them.
- Pre-releases on GitHub that are absent from the site: `2.8.2-pre1`, `2.8.2-pre2` and `2.8.3-pre1`.

### 1.4 Nightlies, dailies and experimentals

- **GT-New-Horizons-Modpack `*-nightly-*` releases are config snapshots**, made by `release-tags.yml` on any tag push.
  - That workflow bundles the latest GTNH-Guide-Pack zip into `config/guidenh/DefaultGuide.zip`.
  - It stamps the questbook version and packs `config/betterquesting/DefaultQuests.json.gz`.
  - It then zips everything as `release/<tag>.zip`.
  - Counts per line, from the sub-agent: 2.10.0 has 42 (2026-11-04 to 2026-12-20), 2.9.0 has 367, 2.8.0 has 163 and 2.7.0 has 119, with smaller counts before that. The total is about 771.
- **Full daily packs:** `GTNewHorizons/GTNH-Daily-Builds` releases, tag `daily-YYYY-MM-DD+<run>`.
  - The body says: "Automated daily build. See workflow run #905 …".
  - Only about 2 weeks are kept: 19 releases on 2026-12-20.
  - According to the wiki `Dev_Builds` page, this mirror has existed since Daily 702 and needs no GitHub account.
  - The DAXXL daily workflow produces these asset names: `GTNH-daily-<today>-server-java8.zip`, `-server-java17-26.zip`, `-mmcprism-java8.zip`, `-mmcprism-java17-26.zip` and `-android-java17-26.mrpack`. That the mirror uses the same names is (unverified); release asset names are not exposed by the MCP release listing.
- **Experimental builds:** these exist only as DAXXL Actions artifacts and need a GitHub login, per the wiki.
- DAXXL build bundles are uploaded with `retention-days: 1`. Do not rely on DAXXL artifacts as a source.

---

## 2. Download URLs

### 2.1 Naming pattern (verified)

```
Host: https://downloads.gtnewhorizons.com/   (Cloudflare R2 public bucket; "server: cloudflare"; no directory listing — / and /ServerPacks/ return the R2 404 page)
B = "" for stable, "betas/" for beta/RC (and 2.4.1)

Server  (Java 17+): ServerPacks/{B}GT_New_Horizons_{VER}_Server_Java_17-{MAX}.zip
Server  (Java 8):   ServerPacks/{B}GT_New_Horizons_{VER}_Server_Java_8.zip
Prism/MultiMC 17+:  Multi_mc_downloads/{B}GT_New_Horizons_{VER}_Java_17-{MAX}.zip
Prism/MultiMC 8:    Multi_mc_downloads/{B}GT_New_Horizons_{VER}_Java_8.zip
Vanilla launcher:   ClientPacks/{B}GT_New_Horizons_{VER}_Client_Java_8.zip     (Java 8 only)
Mobile (Amethyst):  Mobile/{B}GT_New_Horizons_{VER}.mrpack                     (2.9.0-beta-2 and later)
```

`MAX` per version, from versions.json `maxJavaVersion` and confirmed by HEAD:

| MAX | Versions |
|---|---|
| 20 | 2.4.0, 2.4.1, 2.5.0-beta-1 |
| 21 | 2.5.0-RC-1 to 2.7.4, April Fools 2025, 2.8.0-beta-1 to beta-4 |
| 24 | 2.8.0-rc-1 |
| 25 | 2.8.0-rc-2, 2.8.0 to 2.8.4, 2.9.0-beta-1, 2.9.0-beta-2 |
| 26 | 2.9.0-beta-3, 2.9.0-RC-1, RC-2, 2.9.0, 2.9.1, 2.9.2, 2.9.3 |

- DAXXL hard-codes the current suffix as `JAVA_9_ARCHIVE_SUFFIX = "Java_17-26"` in `src/daxxl/defs.py`, together with `GTNH_DEV_CYCLE = "2.10.x"`.
- **Do not hard-code the range.** Read it from versions.json, using `maxJavaVersion` or the URLs directly.

### 2.2 HEAD confirmations (2026-12-20)

| URL | Status | content-length | last-modified |
|---|---|---|---|
| …/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_17-26.zip | 200 | 572,786,303 | Mon, 14 Dec 2026 09:09:26 GMT |
| …/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_8.zip | 200 | 557,438,797 | Mon, 14 Dec 2026 09:10:28 GMT |
| …/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_17-26.zip | 200 | 754,596,395 | Mon, 14 Dec 2026 09:06:19 GMT |
| …/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_8.zip | 200 | 739,236,280 | Mon, 14 Dec 2026 09:07:53 GMT |
| …/ServerPacks/GT_New_Horizons_2.9.0_Server_Java_17-26.zip | 200 | 568,348,402 | Sat, 31 Oct 2026 18:36:53 GMT |
| …/Multi_mc_downloads/GT_New_Horizons_2.9.0_Java_17-26.zip | 200 | 747,848,389 | Sat, 31 Oct 2026 19:53:49 GMT |
| …/ServerPacks/GT_New_Horizons_2.8.4_Server_Java_17-25.zip | 200 | 441,093,161 | Sat, 14 Feb 2026 10:23:54 GMT |
| …/Multi_mc_downloads/GT_New_Horizons_2.8.4_Java_17-25.zip | 200 | 595,584,698 | Sat, 14 Feb 2026 10:27:24 GMT |
| …/ServerPacks/GT_New_Horizons_2.7.4_Server_Java_17-21.zip | 200 | 442,694,842 | Sat, 14 Feb 2026 10:23:10 GMT |
| …/Multi_mc_downloads/GT_New_Horizons_2.7.4_Java_17-21.zip | 200 | 526,461,924 | Sat, 14 Feb 2026 10:25:54 GMT |
| …/ServerPacks/GT_New_Horizons_2.4.0_Server_Java_17-20.zip | 200 | 372,548,743 | Sat, 14 Feb 2026 10:21:47 GMT |
| …/ServerPacks/GT_New_Horizons_2.9.3_Server_Java_17-25.zip (your guess) | **404** | | |
| …/Multi_mc_downloads/GT_New_Horizons_2.9.3_Java_17-25.zip (your guess) | **404** | | |

Host properties seen:
- `accept-ranges: bytes`, so resumable downloads work.
- `cf-cache-status: DYNAMIC`.
- The ETag is an S3/R2 multipart ETag (`"…-110"`), **not** the file's MD5, so it cannot be used as a checksum.
- No `.sha256`, `.sha1` or `.md5` sidecar files exist (all 404). versions.json has no hashes.
- Every file from 2.4.0 to 2.8.4 has a Last-Modified of 2026-02-14, which looks like a bulk re-upload or migration (unverified).
- In 2026 a Reddit thread reported 502 errors from the download host (`https://www.reddit.com/r/GTNH/comments/1r55609/gtnh_pack_downloads/`, title only, unverified).
- A search result mentions an older S3 browser at `https://files.gtnewhorizons.com/` listing "Latest-Stable-Prism-Java-25". On 2026-12-20 that host only served a default nginx page.
- **For CI, cache by URL and use your own SHA-256 recorded at first download.**

### 2.3 Machine-readable index

`GET https://www.gtnewhorizons.com/versions.json` returns an object keyed by version string, in website order:

```json
"2.9.3": {
  "title": "Stable release",            // or "Beta release"
  "description": "<a … href=\"https://github.com/GTNewHorizons/DreamAssemblerXXL/blob/master/releases/changelogs/changelog%20from%202.9.2%20to%202.9.3.md\">Click here to get the changelog</a>.",
  "releaseDate": "2026/12/13",
  "maxJavaVersion": 26,
  "mobileUrl": "https://downloads.gtnewhorizons.com/Mobile/GT_New_Horizons_2.9.3.mrpack",
  "mmc":    { "java8Url": "…_Java_8.zip",        "java17_2XUrl": "…_Java_17-26.zip" },
  "server": { "java8Url": "…_Server_Java_8.zip", "java17_2XUrl": "…_Server_Java_17-26.zip" },
  "client": { "java8Url": "…_Client_Java_8.zip" }
}
```

- The keys seen across all entries are `title`, `description`, `releaseDate`, `maxJavaVersion`, `mobileUrl`, `mmc.{java8Url,java17_2XUrl}`, `server.{java8Url,java17_2XUrl}` and `client.java8Url`.
- The file has no hashes and no sizes.
- The key order is not sorted. Betas from 2.4.1 to 2.8.0-rc-2 come after the stables. **Sort yourself.**
- The source file is `public/versions.json` in GTNewHorizons/GTNewHorizons.github.io. Its commit history is a change feed you can watch.
- The DAXXL download links are not an index. DAXXL only writes changelogs (`releases/changelogs/changelog from X to Y.md`) and manifests; it has no pack URLs.

### 2.4 Rebuilding a pack from DreamAssemblerXXL manifests and the GTNH Maven

The manifest format is `releases/manifests/2.9.3.json`:
- `version: "2.9.3"`, `last_version: "2.9.2"` and `last_updated: "2026-12-13T18:41:30.987129+00:00"`.
- `config: "2.9.3"`, which is the GT-New-Horizons-Modpack tag whose release asset is the config zip.
- `github_mods`: `{name: {version, side}}`. There are about 200 entries, with side one of `BOTH`, `CLIENT`, `SERVER` or `BOTH_JAVA9`. For example: `GT5-Unofficial 5.09.54.279`, `NewHorizonsCoreMod 2.9.108`, `lwjgl3ify 3.1.0 (BOTH_JAVA9)`, `Angelica 2.2.53 (CLIENT)`.
- `external_mods`: 31 entries with the same shape. These are third-party jars that are not built by GTNH, for example `Thaumcraft 4.2.3.5`, `Industrial Craft 2 2.2.2.828`, `Witchery 0.24.1`, `Extra Utilities 1.2.12`, `BiblioCraft 1.11.7`, `CoFH Core 3.1.4-329` and `Biomes O' Plenty 2.1.0.2308`.

The per-version download info is in `gtnh-assets.json` (17,118,254 bytes; not read in full). Its model is `src/daxxl/models/gtnh_version.py`. A `GTNHVersion` has these fields:
- `version_tag`, `filename`
- `download_url`, the GitHub API asset URL
- `browser_download_url`
- `maven_url`
- `curse_file{project_no,file_no}`
- `modrinth_file{sha1,sha512}`
- `extra_assets[]`, which holds forgePatches jars, `version.json` and `*multimc.zip`

The GTNH Maven base is `MAVEN_BASE_URL = "https://nexus.gtnewhorizons.com/repository/releases/com/github/GTNewHorizons/"` (from `src/daxxl/defs.py`). These were HEAD-verified as 200 without authentication on 2026-12-20:
- `…/GT5-Unofficial/5.09.54.279/GT5-Unofficial-5.09.54.279.jar`
- `…/NewHorizonsCoreMod/2.9.108/NewHorizonsCoreMod-2.9.108.jar`
- `…/lwjgl3ify/3.1.0/lwjgl3ify-3.1.0-forgePatches.jar`
- `…/GT5-Unofficial/maven-metadata.xml`, which lists 1479 versions with latest `5.09.55.97` and lastUpdated 20261220120321

Feasibility:
- Yes, a pack can be assembled. DAXXL's own CLI (`assemble_release.py`, `download_release.py`; uv/poetry project) does it in CI every day.
- The README says it needs a GitHub personal access token "to hit the github API without getting rate limited, and to be able to view any private repositories".
- External mods are not on the GTNH Maven. Their source URLs live in `gtnh-assets.json`, presumably CurseForge or other CDNs (unverified), and their redistribution terms differ (see §7).
- Packaging also applies the `server_exclusions`, `client_exclusions` and `server_java8_exclusions`/`server_java9_exclusions` lists from `gtnh-modpack.json`, plus `client_assets/multi_poly` and `server_assets/forge`.
- **Recommendation:** download the official zips for 2.4.0 and later. Assemble only for 2.1.2.0 to 2.3.7, where the official zips are missing.

### 2.5 Manifests for old versions

- The current tree has `2.8.4` and `2.9.0-beta-1` to `2.9.3`, plus `daily`, `experimental`, `previous_daily` and `previous_experimental`.
- Commit `d4744934bb86bb34107eeca565c500cbe4aadfe6` ("Spring Cleanup (#334)", 2026-11-22) removed the older ones.
- At its parent `fb179da7702db128c6d139e1c1ab089b60475be4`:
  - `releases/manifests/` holds 2.5.1 to 2.9.1, including all 2.6/2.7/2.8 betas and RCs.
  - `releases/manifests/old/` holds 2.1.2.0, 2.1.2.4-pre29, 2.2.0.0-RC-1..4, 2.2.0.0, 2.2.0.1, 2.2.3, 2.2.4, 2.2.6–2.2.10, 2.3.0-RC-1..4, 2.3.0–2.3.7, 2.4.0-RC-1, RC-2, 2.4.0, 2.4.1, 2.5.0-beta-1, 2.5.0-RC-1 and 2.5.0.
- Fetch them with `get_file_contents(..., sha="fb179da7…")`.
- Missing even there: 2.2.1, 2.2.2 and 2.2.5.

### 2.6 Prior art: upstream CI smoke test (`DreamAssemblerXXL/.github/workflows/modpack-test.yml`)

- The runner is `ubuntu-24.04`, with a matrix of two variants:
  - Java 26 (Temurin): server args `-Xms1G -Xmx2G … @java9args.txt -jar lwjgl3ify-forgePatches.jar nogui`. Startup timeout 140 s, client `--xmx 3400m`.
  - Java 8: server args `-Xms1G -Xmx2500m … -jar forge-1.7.10-10.13.4.1614-1.7.10-universal.jar nogui`. Startup timeout 240 s, client `--xmx 4400m`.
- The client runs under Xvfb. The apt packages are `xvfb libgl1-mesa-dri xauth libegl1 libegl-mesa0 ffmpeg … xdotool scrot`.
- The instance is installed with `prism-bootstrap 1.0.3 --headless --meta-url https://meta.prismlauncher.org/v1/` (sha256 pinned).
- Mods added for the test: `GTNewHorizons/HeadlessNH 1.1.1` on the client and `GTNewHorizons/Horizon-QA 0.15.1` on both sides.
- `itzg/rcon-cli 1.7.5` drives the server.
- Step timeouts are 10 min to start the server and 15 min for the client run.
- On scheduled runs the Java 26 variant uploads the runtime-generated `.minecraft/GregTech.lang` as artifact `gregtech-lang` (retention 14 days).
- Screenshots and flamegraphs go to rolling prerelease tags `daily-screenshots` and `experimental-screenshots`. The comment explains why: workflow artifacts cannot be embedded in step summaries, but release-asset URLs can.

---

## 3. Java versions per pack line

| Pack line | Java | Evidence |
|---|---|---|
| 1.x to 2.2.x (≤ 2023-02) | Java 8 only | lwjgl3ify was not yet in the pack. Mojang's 1.7.10 version JSON says `"javaVersion": {"component": "jre-legacy", "majorVersion": 8}`. |
| 2.3.0 (2023-03-11) to 2.3.7 | Java 8, or Java 17 & 19 via lwjgl3ify | Wiki `Changelog_2.3.0`, section "lwjgl3ify": "GTNH Can now be run with Java 17 & 19." Official zips for these versions are not hosted any more, and their file naming is (unverified). |
| 2.4.0, 2.4.1, 2.5.0-beta-1 | Java 8 or 17–20 | versions.json `maxJavaVersion: 20` and the file names. |
| 2.5.0-RC-1 to 2.8.0-beta-4, April Fools 2025 | Java 8 or 17–21 | As above. Wiki: "Use Java 17-21 for older releases." |
| 2.8.0-rc-1 | 17–24 | As above. |
| 2.8.0-rc-2 to 2.9.0-beta-2 | 17–25 | Wiki: "Java 25 is only compatible with GTNH 2.8+, and Java 26 with GTNH 2.9+." |
| 2.9.0-beta-3 to 2.9.3, and 2.10 dailies | 17–26 | As above. DAXXL `JAVA_9_ARCHIVE_SUFFIX = "Java_17-26"`. The Technic build uses `TECHNIC_JAVA_VERSION = 25`. |

How to launch each server variant, per `gtnh-modpack.json` exclusions and `modpack-test.yml`:
- **Java 8 server zip:** `startserver.sh` / `startserver.bat`, which run `forge-1.7.10-10.13.4.1614-1.7.10-universal.jar`.
- **Java 17+ server zip:** `startserver-java9.sh` / `.bat` and `java9args.txt`, which run `java @java9args.txt -jar lwjgl3ify-forgePatches.jar nogui`.
- DAXXL strips the java9 files from the Java 8 server zip and the plain start scripts from the Java 17+ zip.
- `java9args.txt` is copied from the lwjgl3ify repo. Its README says: "Create a file named `java9args.txt` with the contents of the file in this repository". It is generated by the gradle task `updateJava9ArgsTxt`.
- The Java 17+ Prism zip carries LWJGL3 `libraries/`, `patches/` and `mmc-pack.json`. Wiki: "The libraries, patches, and mmc-pack.json are only necessary if using Java 17 or newer."
- The Java 25–26 memory flag `-XX:+UseCompactObjectHeaders` is recommended (wiki `Installing_and_Migrating`).
- lwjgl3ify was first released in early 2023; repo id 589051891 was created then (unverified exact date). It ships with the pack as `side: BOTH_JAVA9`; the 2.9.3 manifest has `lwjgl3ify 3.1.0`.

---

## 4. GTNewHorizons/GTNH-Translations

- **Repo:** `https://github.com/GTNewHorizons/GTNH-Translations`, created 2024-02-26, licence GPL-3.0 (GitHub metadata), single branch `master`.
- **Languages (10):** zh_CN, ja_JP, ko_KR, pt_BR, fr_FR, es_ES, tr_TR, de_DE, pl_PL and ru_RU. Each has a ParaTranz project; the IDs are in `paratranz-projects.json` and the README, with zh_CN at `https://paratranz.cn/projects/4964`. The README says new languages need at least 3 translators.

**Layout:**

```
<lang>/GregTech_<lang>.lang                         # e.g. zh_CN/GregTech_zh_CN.lang (214,812 B)
<lang>/config/txloader/load/<modid or "Mod Name[modid]">/lang/<lang>.lang   # per-mod lang overrides (zh_CN: 291 hits)
<lang>/config/txloader/load/BetterQuesting[questbook]/lang/<lang>.lang      # quest book
<lang>/config/txloader/load/Better Questing Quest Book[questbook]/lang/<lang>.lang  # (case/name variant also present)
<lang>/config/txloader/load/GT_ New Horizons[dreamcraft]/lang/<lang>.lang   # NewHorizonsCoreMod
<lang>/config/txloader/load/minecraft/lang/<lang>.lang                       # vanilla overrides
<lang>/config/txloader/load/changelog/guidenh/_<lang>/...md                  # GuideNH pages
<lang>/config/txloader/forceload/____gtnhoverridenames/lang/<lang>.lang      # forced overrides
<lang>/config/{Betterloadingscreen,InGameInfoXML,amazingtrophies}/...        # non-lang config text
daily-history/GregTech.lang                       # English source GregTech.lang (111,951 B), uploaded manually
daily-history/config/txloader/...                 # English sources from the daily pack
daily-history/resources/<Mod Name[modid]>/...     # en_US extracted from every mod jar (~250 mod dirs)
TEMPLATE/, readmes/, src/ (Python, poetry), main.py
```

**Files covered:**
- `GregTech.lang`, which is generated at runtime, so it is uploaded by hand from `daily-history`. The README to-do list says "Eliminate GregTech.lang".
- The quest book through BetterQuesting `[questbook]` lang.
- Per-mod lang overrides delivered through TX Loader `config/txloader/load/...`, plus `forceload/____gtnhoverridenames`.
- Some config text and GuideNH markdown.
- Not supported yet, per the README to-do list: IC2, OpenComputers/Computronics docs and "non-standard config files".

**Tie to pack version:**
- **There is none.** There are no per-version tags and no branches.
- Each language has one rolling tag and release, `<lang>-latest` (for example "zh_CN Latest", published 2026-12-20T06:36:15Z).
- `publish-daily-lang-pack.yml` deletes and recreates that tag every run, and attaches `GTNH-<lang>-Translation-Daily-<YYYY-MM-DD>+<run>.zip`.
- Each zip contains `config/` and `GregTech_<lang>.lang` (from `.github/scripts/pack.py`).
- The translations track the **daily dev build**: `save-daily-modpack-history` downloads the DAXXL daily, unzips it and commits the sources.
- On 2026-12-20, `fr_FR-latest` was last published 2026-09-26. The other nine were republished on 2026-12-20.
- To pair translations with a stable pack, check out the GTNH-Translations commit nearest the pack's release date and run `pack.py <lang>` yourself. This approach is (unverified): there is no official mapping.

**Does the client pack already include zh_CN?**
- It ships no GTNH-Translations overrides.
- GT-New-Horizons-Modpack has `config/txloader/{config.json,forceload,load}` at tag 2.9.3. Code search on the default branch finds only `en_US.lang` files there, plus `load/mainmenu/version.txt`.
- A search for `zh_CN.lang` in that repo matches nothing except a Readme.
- The DAXXL `server_exclusions` drop `config/txloader/` from server zips, so these files exist only on the client.
- Mod jars still carry whatever `assets/<modid>/lang/zh_CN.lang` their authors shipped. That is why GTNH-Translations has `upload-jar-translations`, which imports them into ParaTranz.
- To get a Chinese GTNH, overlay the `zh_CN-latest` zip onto the instance's `.minecraft/` and set the game language.
- Checking a 2.9.3 client zip directly for `zh_CN` files under `config/txloader` was not done. This is (unverified); it would take one 755 MB download and `unzip -l`.

---

## 5. GitHub-hosted runner limits (docs fetched 2026-12-20 by the sub-agent)

| Fact | Value | Source |
|---|---|---|
| Standard Linux runner, **public** repo (`ubuntu-latest`, `ubuntu-24.04`, `ubuntu-22.04`, `ubuntu-26.04`) | 4 vCPU, 16 GB RAM, 14 GB SSD, x64 | https://docs.github.com/en/actions/reference/runners/github-hosted-runners |
| Same, **private** repo | 2 vCPU, 8 GB RAM, 14 GB SSD | same |
| arm64 (`ubuntu-24.04-arm` etc.) | Same split, 4/16 public and 2/8 private. Free on public repos. | same |
| `ubuntu-slim` | 1 vCPU, 5 GB, container, 15-minute job timeout. Unsuitable. | same |
| Real free disk on `/` (ubuntu-24.04) | About 19 GB free of 72 G (`df` from image 20251014.76.1, Oct 2025). Deleting the Android SDK (about 10 GB) and ghcup (about 6 GB) reclaims more. (Not guaranteed.) | https://github.com/actions/runner-images/issues/13189 |
| Job execution time (hosted) | 6 hours | https://docs.github.com/en/actions/reference/limits |
| Workflow run time | 35 days, including waiting and approvals | same |
| Queue time | Only "24 hours" is documented, and only for self-hosted. Hosted: (unverified) | same |
| Matrix | "A job matrix can generate a maximum of 256 jobs per workflow run." | same |
| Concurrent jobs, Free plan | 20 total, 5 macOS. Pro 40, Team 60, Enterprise 500. There is no separate public-repo row. | same |
| Workflow file size | 500 KB | same |
| Queued runs | 500 workflow runs per 10 s | same |
| Actions cache | 10 GB per repo by default. Entries unused for over 7 days are evicted, least-recently-used first. Since 2025/2026 the limit is configurable up to 10,000 GB, and retention up to 90 days (public) or 365 days (private). This is opt-in, needs a payment method or a paid plan, and costs $0.07/GB-month over 10 GB. | https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching ; https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository |
| Cache rate limits | 200 uploads/min, 1500 downloads/min, 400 deletes/min per repo. Key length up to 512 characters. | limits page |
| Artifact retention | Default 90 days. Configurable 1–90 days (public) or 1–400 days (private). `upload-artifact` `retention-days` takes 1–90. Limit of 500 artifacts per job. | repo-settings page; https://github.com/actions/upload-artifact |
| Artifact/Packages storage, Free | 500 MB (Pro 1 GB, Team 2 GB, Enterprise Cloud 50 GB). Overage is $0.25/GB-month. Whether public repos are exempt is (unverified). | https://docs.github.com/en/billing/concepts/product-billing/github-actions |
| Public-repo artifact download | **Not anonymous.** "Read access to the repository is required". The REST download endpoint always needs a token, and the redirect URL expires after 1 minute. A maintainer called this "by design". | https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts ; https://docs.github.com/en/rest/actions/artifacts ; https://github.com/actions/upload-artifact/issues/144 |
| Billing for public repos | "Standard GitHub-hosted or self-hosted runner usage on public repositories will remain free." Hosted runner prices were cut "by up to 39%" on 2026-01-01. The proposed self-hosted $0.002/min fee is postponed. | https://github.blog/changelog/2025-12-16-coming-soon-simpler-pricing-and-a-better-experience-for-github-actions/ ; billing page |
| `GITHUB_TOKEN` API | 1,000 requests per hour per repo | limits page |

What this means for the plan:
- Use public-repo `ubuntu-24.04`: 4 vCPU and 16 GB is enough for upstream's 2 GB server plus 3.4–4.4 GB client test.
- Use one matrix entry per (version × side × Java). For example, 44 versions × 2 sides × 2 Java variants is 176 jobs, under the 256 cap. Only 20 run at once on Free.
- Pack zips (0.37–0.75 GB each) quickly exceed the 10 GB cache. Prefer re-downloading from the R2 host, which allows range requests, or a release-asset mirror. Anonymous users cannot download artifacts.

---

## 6. Minecraft 1.7.10 client, libraries and assets from Mojang

All of these were checked on 2026-12-20 without any account or token, and none redirected.
- **Manifest** `https://piston-meta.mojang.com/mc/game/version_manifest_v2.json` returned 200 (283,077 B). Its latest release is `26.4.1`.
  - The legacy `https://launchermeta.mojang.com/mc/game/version_manifest.json` also returned 200.
- **1.7.10 entry:**
  - URL `https://piston-meta.mojang.com/v1/packages/ed5d8789ed29872ea2ef1c348302b0c55e3f3468/1.7.10.json`
  - sha1 `ed5d8789…`, which matches the downloaded file
  - `time 2021-12-15T15:44:05+00:00`, `releaseTime 2014-05-14T17:29:23+00:00`
- **Client jar:** `https://launcher.mojang.com/v1/objects/e80d9b3bf5085002218d4be59e668bac718abbc6/client.jar` (sha1 e80d9b3b…, 5,256,245 B) returned 200.
  - The same object is also served at `https://piston-data.mojang.com/v1/objects/e80d9b3b…/client.jar` (200).
  - Last-Modified is 12 Apr 2022, with `cache-control: public, max-age=1209600`.
  - **The URL is content-addressed by SHA-1.** It has been the same in the version JSON since at least 2022. Verify with the sha1 rather than trusting the host name.
  - Server jar: `https://launcher.mojang.com/v1/objects/952438ac4e01b4d115c5fc38f891710c4941df29/server.jar` (9,605,030 B) returned 200.
- **Asset index** `1.7.10`: `https://launchermeta.mojang.com/v1/packages/1863782e33ce7b584fc45b037325a1964e095d3e/1.7.10.json` (sha1 matches).
  - It is also served under `piston-meta.mojang.com` (200).
  - It lists 686 objects with `totalSize 112,396,854`.
  - Objects come from `https://resources.download.minecraft.net/<2hex>/<sha1>`; a sample returned 200.
- **Libraries:** 33 entries, all from `https://libraries.minecraft.net/…`. These were HEAD-verified as 200:
  - `org/lwjgl/lwjgl/lwjgl/2.9.1/lwjgl-2.9.1.jar`
  - `lwjgl-platform-2.9.1-natives-linux.jar`
  - The natives classifiers are `natives-linux`, `natives-osx` and `natives-windows`, plus jinput, and twitch for win/osx only.
  - The Java 17+ instance replaces LWJGL2 with LWJGL3 through lwjgl3ify patches in the Prism zip, and Prism meta provides those libraries. The exact source host is (unverified).
- **Account requirement:** downloading needs none. *Launching* the client offline is a launcher matter. Upstream CI does it with prism-bootstrap in headless mode, and has no Microsoft account in the workflow.
- The EULA terms on redistribution are in §7.

---

## 7. Licensing notes for derived data (as each project states it; no legal conclusions)

**GTNH projects:**

| Project | Licence as stated | Source |
|---|---|---|
| GT-New-Horizons-Modpack (config, scripts, quests: the "pack" itself) | **Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International**, full text in `LICENSE`. GitHub shows "Other (NOASSERTION)". | https://github.com/GTNewHorizons/GT-New-Horizons-Modpack/blob/master/LICENSE |
| GT5-Unofficial (GregTech code, recipes and lang generation) | LGPL-3.0 | GitHub repo metadata |
| NewHorizonsCoreMod (dreamcraft) | GPL-3.0 | GitHub repo metadata |
| DreamAssemblerXXL | LGPL-3.0 (`LICENSE.txt`) | GitHub repo metadata |
| GTNH-Translations | GPL-3.0 | GitHub repo metadata |
| Per-mod licences | DAXXL keeps `licenses_from_boubou.json` (33,518 B) and a licence field per mod in `gtnh-assets.json` ("All Mods that are part of the modpack, including license, versions, etc"). Neither was read in this pass. | DAXXL README |

- Some parts are third-party and not GTNH-built (`external_mods`). These include Thaumcraft, IC2, Witchery, Extra Utilities, BiblioCraft, CoFH Core, Biomes O' Plenty, JourneyMap and others. Their own terms apply, and they are often all-rights-reserved (unverified per mod).
- The wiki says CurseForge distribution before 2.9.0 used "a mod downloader to shortcircuit old policy about mod upload at CurseForge". That suggests redistribution permission differs from mod to mod.

CC BY-NC-SA 4.0, in the licence's own words:
- It grants the right to "reproduce and Share the Licensed Material, in whole or in part, for NonCommercial purposes only" and to "produce, reproduce, and Share Adapted Material for NonCommercial purposes only".
- On attribution, you must retain the creator identification, copyright notice and licence notice, and "indicate if You modified the Licensed Material".
- On ShareAlike, Adapted Material must carry "a Creative Commons license with the same License Elements, this version or later, or a BY-NC-SA Compatible License".
- §4 covers database extraction: "the right to extract, reuse, reproduce, and Share all or a substantial portion of the contents of the database for NonCommercial purposes only".

**Mojang/Microsoft.** EULA at https://www.minecraft.net/en-us/eula; the page shows no revision date:
- "Do not distribute or make commercial use of anything we've made without our permission."
- "you must not distribute anything we've made unless we specifically agree to it." What "we've made" covers: "updates, patches, downloadable or Marketplace content, add-ons, or modified versions of a game, part of those things, … audio-visual content, or anything else we've made."
- On ownership: "a single Minecraft block (including its textures and its 'look and feel') - we own that".
- On mods: "Basically, Mods are okay to distribute; hacked versions or Modded Versions of the game client or server software are not okay to distribute." A Mod is "something original … that doesn't contain a substantial part of our copyrightable code or content."
- On tools: "You may develop tools, plug-ins and services as long as they do not seem official or approved by us".

Usage Guidelines at https://www.minecraft.net/en-us/usage-guidelines (aka.ms/MCUsageGuidelines):
- On what counts as assets: "Our assets, we mean the code, software, graphics, textures, images, models, sounds and other audio from any of our games and any videos or screenshots taken from our games".
- "Do not redistribute our games or any alterations of our games or game files".
- "Do not make commercial use or commercially exploit anything that we have made unless these guidelines say it's okay".
- On personal use: "We are very relaxed about things you create for yourself … non-commercial blogs, servers, community forums, fan sites, fan clubs".
- They define commercial use as "any uses of our name, brand, or assets that you use and share with others (regardless of whether you receive payment or provide it for free)".
- "You are allowed to create, use, and share videos, streams, and screenshots of you playing or using Minecraft."
- Required disclaimer: "NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT".
- "All permissions and consents are given by us at our discretion and may be revoked at any time".

Points that matter for the design. These are statements of fact, not conclusions:
- Rendered item icons are built from vanilla and mod textures. Mojang's guidelines name "textures, images, models" and "screenshots" as its assets. Mod textures are under each mod's own licence.
- Item names and recipes come from mod code and lang files, which are under the licences above.
- The quest text and config come from the CC BY-NC-SA pack repo.
- Translations in GTNH-Translations are GPL-3.0.
- CI that downloads the official zips and the Mojang client and does not republish them avoids the redistribution questions. Publishing the pack zips, the client jar or the asset objects as artifacts or release assets is the step the EULA text above addresses.
