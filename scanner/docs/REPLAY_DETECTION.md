# Replay detection: has this fabric photo been used before?

The cheapest way to pass a bad roll is to submit photos of a good one again: cropped, turned,
relit, compressed or photographed off a screen. Signed cameras (C2PA) do not stop the last one
(Scoop, USENIX Security 2025). `services/evidence/replay.py` keeps local weave features (RootSIFT,
up to 1,000 per photo) and counts how many line up under one camera move (RANSAC homography).

## Study

`training/evidence/replay_study.py`, Kaggle CPU kernel `evidence/kaggle/replay_study/run.py`.
Per fabric, 40 stored photos; each is altered seven ways and searched for among all stored photos
of the same cloth, so other metres of the same fabric are the honest cases. Compared with a 64-bit
perceptual hash and a DINOv2 ViT-B/14 global embedding (the usual image search). MVTec AD textures
are the development set, WFDD (four fabrics) the held-out test. Raw tables and score matrices:
[replay-study/2026-12-16-full-2](replay-study/2026-12-16-full-2/replay_study.md); the rule
comparison is `python training/evidence/replay_rules.py docs/replay-study/2026-12-16-full-2`.

## Results (WFDD, held out)

Finding the photo it was copied from (top-1 among 40 photos of the same cloth):

| Reuse | Weave features | Perceptual hash | DINOv2 |
|---|---|---|---|
| Cropped | 99 % | 12 % | 36 % |
| Turned and zoomed | 94 % | 31 % | 24 % |
| Taken at an angle | 99 % | 81 % | 28 % |
| Relit | 94 % | 99 % | 91 % |
| Compressed and blurred | 98 % | 99 % | 81 % |
| Photographed off a screen | 76 % | 67 % | 18 % |
| All at once | 79 % | 7 % | 6 % |

Saying yes or no (replays caught / honest photos flagged), cut-off chosen on MVTec AD, after
removing near-duplicate photos that the datasets themselves contain (see below):

| Reuse | One cut-off for all fabrics (205 features) | Per fabric (2 x its own most-shared) |
|---|---|---|
| Cropped | 85 % / 0 % | 74 % / 0 % |
| Turned and zoomed | 87 % / 1.2 % | 77 % / 1.3 % |
| Taken at an angle | 92 % / 0 % | 86 % / 0 % |
| Relit | 86 % / 3.1 % | 87 % / 0 % |
| Compressed and blurred | 78 % / 1.2 % | 84 % / 0 % |
| Photographed off a screen | 25 % / 0 % | 29 % / 3.8 % |
| All at once | 2 % / 0 % | 32 % / 0 % |

What this shows:

1. **Weave features find the source photo where global search fails.** A crop or a turn defeats
   the perceptual hash and DINOv2 (12-36 % top-1); weave features find it 94-99 % of the time.
   The hash is still best for a plain relit or recompressed copy, so the two belong together.
2. **One number for every fabric does not work.** On plain cloth two honest photos share under
   10 features; on grid cloth the median honest pair shares 70 and on prints up to a few hundred,
   from the pattern alone. A cut-off set per fabric from its own earlier photos keeps honest
   flags near zero on every fabric (`cut_for_fabric`, alpha 2.0).
3. **Screen recaptures are the open problem.** The source is still ranked first 76 % of the time,
   but a yes/no decision catches only about 30 % without flagging honest photos. A recapture
   detector (screen pixel grid, moire) is the natural next step.
4. **The check found duplicates inside the public datasets.** Some stored pairs share 270-1,000
   features while the rest of their fabric shares under 10: 9 of 40 sampled WFDD pink_flower
   photos and 2 each in carpet, leather, wood and yellow_cloth. These look like overlapping crops
   of the same cloth, which matters for anyone who splits these sets into train and test.

## Limits

- The alterations are simulated. Real reuse (a second phone, a real screen) needs a small set of
  phone photos of a few rolls, taken twice.
- 40 photos per fabric, so a flag rate below about 0.1 % cannot be resolved.
