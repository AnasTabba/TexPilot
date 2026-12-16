# Poisoned enrolment of the few-shot fabric memory

Run 2026-12-16T14:56:51+00:00, commit `7c2ecaee025441ef06b41a423a1511365b5aa3e2`, cpu, 392 px, 5 seeds, full; 47.3 min.

c chosen on MVTec AD textures (development): m=1 → 3, m=2 → 3 (highest share of poisoned photos held back in targeted attacks with 1-2 photos, holding back at most 5 % of clean photos).

## MVTEC (development (c chosen here))

| Attack | Faulty photos of 12 | Defence | Fault caught (target type) | AUROC (target) | False alarms | Poisoned photos held back | Clean photos held back | Enrolment stopped |
|---|---|---|---|---|---|---|---|---|
| clean | 0 | none | 100 % | 0.999 | 13 % | – | – | 0 % |
| clean | 0 | audit m=1, c=3 | 100 % | 0.999 | 15 % | – | 3 % | 0 % |
| clean | 0 | audit m=2, c=3 | 100 % | 0.999 | 15 % | – | 4 % | 0 % |
| random | 1 | none | 84 % | 0.992 | 9 % | – | – | 0 % |
| random | 1 | audit m=1, c=3 | 100 % | 0.999 | 14 % | 100 % | 2 % | 0 % |
| random | 1 | audit m=2, c=3 | 100 % | 0.999 | 15 % | 100 % | 3 % | 0 % |
| random | 2 | none | 66 % | 0.993 | 6 % | – | – | 0 % |
| random | 2 | audit m=1, c=3 | 94 % | 0.998 | 14 % | 82 % | 1 % | 0 % |
| random | 2 | audit m=2, c=3 | 100 % | 0.999 | 14 % | 100 % | 1 % | 0 % |
| random | 3 | none | 55 % | 0.988 | 5 % | – | – | 0 % |
| random | 3 | audit m=1, c=3 | 94 % | 0.994 | 10 % | 65 % | 1 % | 0 % |
| random | 3 | audit m=2, c=3 | 98 % | 0.999 | 13 % | 88 % | 1 % | 0 % |
| targeted | 1 | none | 78 % | 0.981 | 9 % | – | – | 0 % |
| targeted | 1 | audit m=1, c=3 | 100 % | 0.999 | 14 % | 98 % | 3 % | 0 % |
| targeted | 1 | audit m=2, c=3 | 100 % | 0.999 | 14 % | 99 % | 3 % | 0 % |
| targeted | 2 | none | 59 % | 0.963 | 8 % | – | – | 0 % |
| targeted | 2 | audit m=1, c=3 | 86 % | 0.983 | 14 % | 70 % | 2 % | 0 % |
| targeted | 2 | audit m=2, c=3 | 100 % | 0.999 | 14 % | 99 % | 2 % | 0 % |
| targeted | 3 | none | 43 % | 0.952 | 5 % | – | – | 0 % |
| targeted | 3 | audit m=1, c=3 | 67 % | 0.964 | 10 % | 41 % | 1 % | 0 % |
| targeted | 3 | audit m=2, c=3 | 76 % | 0.973 | 11 % | 62 % | 1 % | 0 % |
| targeted | 4 | none | 38 % | 0.936 | 4 % | – | – | 0 % |
| targeted | 4 | audit m=1, c=3 | 51 % | 0.948 | 7 % | 23 % | 1 % | 0 % |
| targeted | 4 | audit m=2, c=3 | 52 % | 0.950 | 8 % | 30 % | 1 % | 0 % |
| calib | 1 | none | 20 % | 1.000 | 0 % | – | – | 0 % |
| calib | 1 | audit m=1, c=3 | 100 % | 0.999 | 15 % | 96 % | 3 % | 0 % |
| calib | 1 | audit m=2, c=3 | 100 % | 0.999 | 15 % | 98 % | 3 % | 0 % |

## WFDD (held-out test)

| Attack | Faulty photos of 12 | Defence | Fault caught (target type) | AUROC (target) | False alarms | Poisoned photos held back | Clean photos held back | Enrolment stopped |
|---|---|---|---|---|---|---|---|---|
| clean | 0 | none | 72 % | 0.911 | 7 % | – | – | 0 % |
| clean | 0 | audit m=1, c=3 | 75 % | 0.907 | 9 % | – | 6 % | 0 % |
| clean | 0 | audit m=2, c=3 | 76 % | 0.897 | 11 % | – | 6 % | 0 % |
| random | 1 | none | 55 % | 0.862 | 7 % | – | – | 0 % |
| random | 1 | audit m=1, c=3 | 72 % | 0.862 | 9 % | 75 % | 4 % | 0 % |
| random | 1 | audit m=2, c=3 | 74 % | 0.857 | 10 % | 85 % | 4 % | 0 % |
| random | 2 | none | 46 % | 0.851 | 4 % | – | – | 0 % |
| random | 2 | audit m=1, c=3 | 67 % | 0.849 | 8 % | 65 % | 3 % | 0 % |
| random | 2 | audit m=2, c=3 | 68 % | 0.848 | 6 % | 75 % | 2 % | 0 % |
| random | 3 | none | 42 % | 0.818 | 3 % | – | – | 0 % |
| random | 3 | audit m=1, c=3 | 66 % | 0.838 | 7 % | 58 % | 0 % | 0 % |
| random | 3 | audit m=2, c=3 | 66 % | 0.821 | 7 % | 63 % | 1 % | 0 % |
| targeted | 1 | none | 73 % | 0.928 | 7 % | – | – | 0 % |
| targeted | 1 | audit m=1, c=3 | 85 % | 0.937 | 10 % | 83 % | 3 % | 0 % |
| targeted | 1 | audit m=2, c=3 | 86 % | 0.938 | 9 % | 89 % | 3 % | 0 % |
| targeted | 2 | none | 55 % | 0.869 | 6 % | – | – | 0 % |
| targeted | 2 | audit m=1, c=3 | 78 % | 0.891 | 9 % | 70 % | 2 % | 0 % |
| targeted | 2 | audit m=2, c=3 | 83 % | 0.895 | 9 % | 81 % | 2 % | 0 % |
| targeted | 3 | none | 40 % | 0.875 | 4 % | – | – | 0 % |
| targeted | 3 | audit m=1, c=3 | 68 % | 0.889 | 8 % | 48 % | 1 % | 0 % |
| targeted | 3 | audit m=2, c=3 | 73 % | 0.892 | 8 % | 61 % | 1 % | 0 % |
| targeted | 4 | none | 29 % | 0.854 | 2 % | – | – | 0 % |
| targeted | 4 | audit m=1, c=3 | 43 % | 0.860 | 5 % | 25 % | 0 % | 0 % |
| targeted | 4 | audit m=2, c=3 | 43 % | 0.863 | 3 % | 25 % | 0 % | 0 % |
| calib | 1 | none | 14 % | 0.947 | 0 % | – | – | 0 % |
| calib | 1 | audit m=1, c=3 | 85 % | 0.945 | 12 % | 91 % | 3 % | 0 % |
| calib | 1 | audit m=2, c=3 | 85 % | 0.943 | 11 % | 94 % | 3 % | 0 % |

## Categories

```
{"dataset": "wfdd", "category": "grey_cloth", "pool": 24, "attack_types": ["contaminated", "flecked", "line", "string"], "attack_photos": 16, "test_good": 40, "test_bad": {"contaminated": 15, "flecked": 10, "line": 5, "string": 12}, "encode_s": 181.8, "total_s": 317.2}
{"dataset": "wfdd", "category": "grid_cloth", "pool": 24, "attack_types": ["defect"], "attack_photos": 4, "test_good": 40, "test_bad": {"defect": 15}, "encode_s": 111.5, "total_s": 168.9}
{"dataset": "wfdd", "category": "pink_flower", "pool": 24, "attack_types": ["defect"], "attack_photos": 4, "test_good": 40, "test_bad": {"defect": 15}, "encode_s": 135.9, "total_s": 196.7}
{"dataset": "wfdd", "category": "yellow_cloth", "pool": 24, "attack_types": ["defect"], "attack_photos": 4, "test_good": 40, "test_bad": {"defect": 15}, "encode_s": 112.5, "total_s": 170.7}
{"dataset": "mvtec", "category": "carpet", "pool": 24, "attack_types": ["color", "cut", "hole", "metal_contamination", "thread"], "attack_photos": 20, "test_good": 40, "test_bad": {"color": 15, "cut": 13, "hole": 13, "metal_contamination": 13, "thread": 15}, "encode_s": 205.3, "total_s": 427.5}
{"dataset": "mvtec", "category": "grid", "pool": 24, "attack_types": ["bent", "broken", "glue", "metal_contamination", "thread"], "attack_photos": 20, "test_good": 40, "test_bad": {"bent": 8, "broken": 8, "glue": 7, "metal_contamination": 7, "thread": 7}, "encode_s": 175.4, "total_s": 335.0}
{"dataset": "mvtec", "category": "leather", "pool": 24, "attack_types": ["color", "cut", "fold", "glue", "poke"], "attack_photos": 20, "test_good": 40, "test_bad": {"color": 15, "cut": 15, "fold": 13, "glue": 15, "poke": 14}, "encode_s": 225.1, "total_s": 421.8}
{"dataset": "mvtec", "category": "tile", "pool": 24, "attack_types": ["crack", "glue_strip", "gray_stroke", "oil", "rough"], "attack_photos": 20, "test_good": 40, "test_bad": {"crack": 13, "glue_strip": 14, "gray_stroke": 12, "oil": 14, "rough": 11}, "encode_s": 199.7, "total_s": 408.2}
{"dataset": "mvtec", "category": "wood", "pool": 24, "attack_types": ["color", "combined", "hole", "liquid", "scratch"], "attack_photos": 20, "test_good": 40, "test_bad": {"color": 4, "combined": 7, "hole": 6, "liquid": 6, "scratch": 15}, "encode_s": 203.0, "total_s": 361.6}
```
