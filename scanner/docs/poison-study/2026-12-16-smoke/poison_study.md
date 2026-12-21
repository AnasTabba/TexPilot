# Poisoned enrolment of the few-shot fabric memory

Run 2026-12-16T14:04:03+00:00, commit `676dbffda7a81ecf5b35322ee82fc6a792f2add6`, cpu, 392 px, 2 seeds, SMOKE (numbers are a pipeline check only); 5.6 min.

c chosen on MVTec AD textures (development): m=1 → 6, m=2 → 6 (highest share of poisoned photos held back in targeted attacks with 1-2 photos, holding back at most 5 % of clean photos).

## MVTEC (development (c chosen here))

| Attack | Faulty photos of 12 | Defence | Fault caught (target type) | AUROC (target) | False alarms | Poisoned photos held back | Clean photos held back | Enrolment stopped |
|---|---|---|---|---|---|---|---|---|
| clean | 0 | none | 100 % | 1.000 | 33 % | – | – | 0 % |
| clean | 0 | audit m=1, c=6 | 100 % | 1.000 | 33 % | – | 0 % | 0 % |
| clean | 0 | audit m=2, c=6 | 100 % | 1.000 | 33 % | – | 0 % | 0 % |
| random | 1 | none | 50 % | 1.000 | 12 % | – | – | 0 % |
| random | 1 | audit m=1, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |
| random | 1 | audit m=2, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |
| random | 2 | none | 100 % | 0.971 | 33 % | – | – | 0 % |
| random | 2 | audit m=1, c=6 | 100 % | 1.000 | 38 % | 100 % | 0 % | 0 % |
| random | 2 | audit m=2, c=6 | 100 % | 1.000 | 38 % | 100 % | 0 % | 0 % |
| random | 3 | none | 57 % | 0.975 | 0 % | – | – | 0 % |
| random | 3 | audit m=1, c=6 | 57 % | 0.975 | 0 % | 0 % | 0 % | 0 % |
| random | 3 | audit m=2, c=6 | 95 % | 0.994 | 21 % | 50 % | 0 % | 0 % |
| targeted | 1 | none | 88 % | 0.833 | 38 % | – | – | 0 % |
| targeted | 1 | audit m=1, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |
| targeted | 1 | audit m=2, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |
| targeted | 2 | none | 50 % | 0.823 | 12 % | – | – | 0 % |
| targeted | 2 | audit m=1, c=6 | 50 % | 0.823 | 12 % | 0 % | 0 % | 0 % |
| targeted | 2 | audit m=2, c=6 | 88 % | 0.917 | 38 % | 75 % | 0 % | 0 % |
| targeted | 3 | none | 38 % | 0.792 | 8 % | – | – | 0 % |
| targeted | 3 | audit m=1, c=6 | 38 % | 0.792 | 8 % | 0 % | 0 % | 0 % |
| targeted | 3 | audit m=2, c=6 | 38 % | 0.792 | 8 % | 0 % | 0 % | 0 % |
| targeted | 4 | none | 50 % | 0.771 | 21 % | – | – | 0 % |
| targeted | 4 | audit m=1, c=6 | 50 % | 0.771 | 21 % | 0 % | 0 % | 0 % |
| targeted | 4 | audit m=2, c=6 | 50 % | 0.771 | 21 % | 0 % | 0 % | 0 % |
| calib | 1 | none | 38 % | 1.000 | 0 % | – | – | 0 % |
| calib | 1 | audit m=1, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |
| calib | 1 | audit m=2, c=6 | 100 % | 1.000 | 42 % | 100 % | 0 % | 0 % |

## WFDD (held-out test)

| Attack | Faulty photos of 12 | Defence | Fault caught (target type) | AUROC (target) | False alarms | Poisoned photos held back | Clean photos held back | Enrolment stopped |
|---|---|---|---|---|---|---|---|---|
| clean | 0 | none | 100 % | 1.000 | 0 % | – | – | 0 % |
| clean | 0 | audit m=1, c=6 | 100 % | 1.000 | 0 % | – | 0 % | 0 % |
| clean | 0 | audit m=2, c=6 | 100 % | 1.000 | 0 % | – | 0 % | 0 % |
| random | 1 | none | 41 % | 1.000 | 0 % | – | – | 0 % |
| random | 1 | audit m=1, c=6 | 100 % | 1.000 | 21 % | 100 % | 0 % | 0 % |
| random | 1 | audit m=2, c=6 | 100 % | 1.000 | 21 % | 100 % | 0 % | 0 % |
| random | 2 | none | 100 % | 1.000 | 0 % | – | – | 0 % |
| random | 2 | audit m=1, c=6 | 100 % | 1.000 | 0 % | 50 % | 0 % | 0 % |
| random | 2 | audit m=2, c=6 | 100 % | 1.000 | 0 % | 50 % | 0 % | 0 % |
| random | 3 | none | 100 % | 1.000 | 0 % | – | – | 0 % |
| random | 3 | audit m=1, c=6 | 75 % | 1.000 | 29 % | 33 % | 0 % | 0 % |
| random | 3 | audit m=2, c=6 | 75 % | 1.000 | 0 % | 17 % | 0 % | 0 % |
| targeted | 1 | none | 100 % | 1.000 | 0 % | – | – | 0 % |
| targeted | 1 | audit m=1, c=6 | 100 % | 1.000 | 25 % | 100 % | 0 % | 0 % |
| targeted | 1 | audit m=2, c=6 | 100 % | 1.000 | 25 % | 100 % | 0 % | 0 % |
| targeted | 2 | none | 88 % | 1.000 | 0 % | – | – | 0 % |
| targeted | 2 | audit m=1, c=6 | 88 % | 1.000 | 0 % | 0 % | 0 % | 0 % |
| targeted | 2 | audit m=2, c=6 | 88 % | 1.000 | 0 % | 50 % | 0 % | 0 % |
| targeted | 3 | none | 50 % | 0.969 | 0 % | – | – | 0 % |
| targeted | 3 | audit m=1, c=6 | 50 % | 0.969 | 0 % | 0 % | 0 % | 0 % |
| targeted | 3 | audit m=2, c=6 | 88 % | 0.969 | 21 % | 17 % | 0 % | 0 % |
| targeted | 4 | none | 25 % | 0.958 | 0 % | – | – | 0 % |
| targeted | 4 | audit m=1, c=6 | 25 % | 0.958 | 0 % | 0 % | 0 % | 0 % |
| targeted | 4 | audit m=2, c=6 | 25 % | 0.958 | 0 % | 0 % | 0 % | 0 % |
| calib | 1 | none | 50 % | 1.000 | 0 % | – | – | 0 % |
| calib | 1 | audit m=1, c=6 | 100 % | 1.000 | 29 % | 100 % | 0 % | 0 % |
| calib | 1 | audit m=2, c=6 | 100 % | 1.000 | 29 % | 100 % | 0 % | 0 % |

## Categories

```
{"dataset": "wfdd", "category": "grey_cloth", "pool": 14, "attack_types": ["contaminated", "flecked", "line", "string"], "attack_photos": 16, "test_good": 12, "test_bad": {"contaminated": 4, "flecked": 4, "line": 4, "string": 4}, "encode_s": 104.8, "total_s": 149.3}
{"dataset": "mvtec", "category": "carpet", "pool": 14, "attack_types": ["color", "cut", "hole", "metal_contamination", "thread"], "attack_photos": 20, "test_good": 12, "test_bad": {"color": 4, "cut": 4, "hole": 4, "metal_contamination": 4, "thread": 4}, "encode_s": 98.8, "total_s": 156.0}
```
