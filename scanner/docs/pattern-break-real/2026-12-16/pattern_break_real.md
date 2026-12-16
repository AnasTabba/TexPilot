# Pattern-break check on real fabric photos

Run 20261216-125743-pattern-break. pattern_break.py from `claude/scanner-depth` at `67813ad82afc`, threshold 1.9. Photos built by the retrain-v2 builder at `282dd6f42991`, at most 1500 per source, real only.

A clean photo flagged is a false alarm. A defect photo counts as flagged if the check marks anything; 'with a box' counts only boxes touching the defect's mask, for sources that have masks.

| Group | Photos | False alarms on clean | Flagged on defect | With a box on it |
|---|---:|---|---|---|
| **All real photos** | 11262 | 22.1% (1495 of 6781) | 60.1% (2692 of 4481) | 42.2% (964 of 2284) |
| All except WFDD | 9951 | 20.2% (1154 of 5700) | 61.6% (2618 of 4251) | 43.8% (900 of 2054) |
| Clean-fabric sets (fabrics outside the defect sets) | 2711 | 25.2% (682 of 2711) | n/a | n/a |
| aitex | 567 | 0.5% (2 of 400) | 10.2% (17 of 167) | 7.8% (13 of 167) |
| annotated_textile_fabric | 750 | 22.0% (165 of 750) | n/a | n/a |
| bdfd9 | 1017 | 50.0% (1 of 2) | 70.8% (719 of 1015) | 63.0% (640 of 1015) |
| biodegradable_fabrics | 746 | 31.2% (233 of 746) | n/a | n/a |
| cottonfabricimagebd | 488 | 17.4% (85 of 488) | n/a | n/a |
| dme | 97 | 0.0% (0 of 17) | 32.5% (26 of 80) | n/a |
| fabric_stain | 465 | 26.5% (18 of 68) | 67.0% (266 of 397) | n/a |
| fabricspot | 536 | 36.1% (13 of 36) | 60.6% (303 of 500) | 38.4% (192 of 500) |
| fabrid | 1481 | 56.9% (420 of 738) | 74.4% (553 of 743) | n/a |
| itd | 1202 | 0.8% (5 of 600) | 61.1% (368 of 602) | n/a |
| mendeley_663j | 618 | 4.1% (10 of 243) | 82.7% (310 of 375) | n/a |
| msminhas_fabricdefect | 24 | n/a | 29.2% (7 of 24) | 29.2% (7 of 24) |
| mvtec | 731 | 0.0% (0 of 585) | 2.7% (4 of 146) | 2.7% (4 of 146) |
| raw_fabrid | 502 | 1.0% (3 of 300) | 22.3% (45 of 202) | 21.8% (44 of 202) |
| textileclass7 | 727 | 27.4% (199 of 727) | n/a | n/a |
| wfdd | 1311 | 31.5% (341 of 1081) | 32.2% (74 of 230) | 27.8% (64 of 230) |

## Defect classes

| Class | Flagged | With a box |
|---|---|---|
| broken_yarn | 48.4% (198 of 409) | 39.8% (88 of 221) |
| contamination | 68.5% (215 of 314) | 64.6% (203 of 314) |
| fold_crease | 86.0% (129 of 150) | 7.1% (1 of 14) |
| hole | 77.4% (692 of 894) | 60.3% (70 of 116) |
| misweave | 40.3% (170 of 422) | 26.0% (90 of 346) |
| other | 46.2% (462 of 999) | 21.7% (86 of 397) |
| slub_knot | 76.0% (187 of 246) | 71.1% (175 of 246) |
| stain | 61.0% (639 of 1047) | 39.8% (251 of 630) |

Mean 0.771 s per photo on one CPU core (photos at most 1024 px).

Skipped sources: {'what': 'source factory', 'why': 'not found under /tmp/texpilot-raw; upload texpilot-factory'}
