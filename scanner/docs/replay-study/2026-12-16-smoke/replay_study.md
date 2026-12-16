# Replay study: reused fabric photos

Run 2026-12-16T14:26:05+00:00, commit `03d4c654817643d1f36f5d388e6e6ba91b2218d2`, 12 photos per category, SMOKE (pipeline check only); 2.6 min.

Weave cut-off chosen on MVTec AD textures: 9 agreeing features (at most 0.1% of honest pairs flagged there).

## MVTEC (development, cut-off chosen here), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught at the fixed cut-off | Honest flagged at the cut-off |
|---|---|---|---|---|---|---|
| crop | phash | 0.575 | 0.0 % | 8.3 % | – | – |
| crop | dinov2 | 0.595 | 8.3 % | 25.0 % | – | – |
| crop | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| turn_zoom | phash | 0.793 | 8.3 % | 58.3 % | – | – |
| turn_zoom | dinov2 | 0.577 | 8.3 % | 50.0 % | – | – |
| turn_zoom | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| tilt | phash | 0.991 | 83.3 % | 100.0 % | – | – |
| tilt | dinov2 | 0.630 | 0.0 % | 16.7 % | – | – |
| tilt | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| light | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| light | dinov2 | 0.984 | 66.7 % | 91.7 % | – | – |
| light | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| jpeg_blur | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| jpeg_blur | dinov2 | 1.000 | 100.0 % | 100.0 % | – | – |
| jpeg_blur | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| screen | phash | 0.967 | 58.3 % | 83.3 % | – | – |
| screen | dinov2 | 0.604 | 0.0 % | 25.0 % | – | – |
| screen | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| all | phash | 0.590 | 0.0 % | 16.7 % | – | – |
| all | dinov2 | 0.498 | 0.0 % | 0.0 % | – | – |
| all | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |

## WFDD (held-out test), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught at the fixed cut-off | Honest flagged at the cut-off |
|---|---|---|---|---|---|---|
| crop | phash | 0.850 | 8.3 % | 25.0 % | – | – |
| crop | dinov2 | 0.898 | 25.0 % | 83.3 % | – | – |
| crop | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| turn_zoom | phash | 0.778 | 25.0 % | 50.0 % | – | – |
| turn_zoom | dinov2 | 0.706 | 8.3 % | 50.0 % | – | – |
| turn_zoom | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| tilt | phash | 0.968 | 75.0 % | 91.7 % | – | – |
| tilt | dinov2 | 0.760 | 25.0 % | 66.7 % | – | – |
| tilt | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| light | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| light | dinov2 | 0.968 | 66.7 % | 100.0 % | – | – |
| light | weave | 0.957 | 91.7 % | 91.7 % | 91.7 % | 0.0 % |
| jpeg_blur | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| jpeg_blur | dinov2 | 0.951 | 58.3 % | 100.0 % | – | – |
| jpeg_blur | weave | 1.000 | 100.0 % | 100.0 % | 100.0 % | 0.0 % |
| screen | phash | 0.924 | 33.3 % | 66.7 % | – | – |
| screen | dinov2 | 0.627 | 8.3 % | 25.0 % | – | – |
| screen | weave | 0.823 | 66.7 % | 66.7 % | 66.7 % | 0.0 % |
| all | phash | 0.636 | 0.0 % | 8.3 % | – | – |
| all | dinov2 | 0.601 | 0.0 % | 25.0 % | – | – |
| all | weave | 0.875 | 75.0 % | 75.0 % | 58.3 % | 0.0 % |

