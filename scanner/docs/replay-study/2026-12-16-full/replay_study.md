# Replay study: reused fabric photos

Run 2026-12-16T16:15:01+00:00, commit `bf5d6430001ddbfe0ec4c831e225d205074b64b0`, 50 photos per category, full; 106.5 min.

Weave cut-off chosen on MVTec AD textures: 265 agreeing features (at most 0.1% of honest pairs flagged there).

## MVTEC (development, cut-off chosen here), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught at the fixed cut-off | Honest flagged at the cut-off |
|---|---|---|---|---|---|---|
| crop | phash | 0.623 | 0.8 % | 6.0 % | – | – |
| crop | dinov2 | 0.741 | 8.8 % | 32.4 % | – | – |
| crop | weave | 0.999 | 84.8 % | 99.6 % | 64.4 % | 0.1 % |
| turn_zoom | phash | 0.738 | 10.8 % | 26.8 % | – | – |
| turn_zoom | dinov2 | 0.643 | 3.6 % | 22.4 % | – | – |
| turn_zoom | weave | 0.999 | 94.0 % | 98.8 % | 83.2 % | 0.1 % |
| tilt | phash | 0.952 | 40.4 % | 70.0 % | – | – |
| tilt | dinov2 | 0.699 | 4.8 % | 26.0 % | – | – |
| tilt | weave | 1.000 | 94.4 % | 98.8 % | 81.6 % | 0.1 % |
| light | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| light | dinov2 | 0.979 | 69.6 % | 97.6 % | – | – |
| light | weave | 1.000 | 99.6 % | 100.0 % | 99.6 % | 0.2 % |
| jpeg_blur | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| jpeg_blur | dinov2 | 0.995 | 80.4 % | 99.2 % | – | – |
| jpeg_blur | weave | 1.000 | 100.0 % | 100.0 % | 94.8 % | 0.1 % |
| screen | phash | 0.913 | 28.0 % | 58.8 % | – | – |
| screen | dinov2 | 0.661 | 2.4 % | 19.2 % | – | – |
| screen | weave | 0.993 | 80.8 % | 86.4 % | 62.4 % | 0.0 % |
| all | phash | 0.576 | 0.0 % | 4.0 % | – | – |
| all | dinov2 | 0.570 | 0.8 % | 5.6 % | – | – |
| all | weave | 0.980 | 56.8 % | 84.8 % | 9.6 % | 0.0 % |

## WFDD (held-out test), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught at the fixed cut-off | Honest flagged at the cut-off |
|---|---|---|---|---|---|---|
| crop | phash | 0.674 | 2.0 % | 9.5 % | – | – |
| crop | dinov2 | 0.776 | 8.5 % | 40.0 % | – | – |
| crop | weave | 1.000 | 96.0 % | 99.5 % | 70.5 % | 0.0 % |
| turn_zoom | phash | 0.820 | 18.0 % | 37.0 % | – | – |
| turn_zoom | dinov2 | 0.671 | 4.5 % | 23.5 % | – | – |
| turn_zoom | weave | 0.993 | 95.5 % | 97.0 % | 85.0 % | 0.0 % |
| tilt | phash | 0.985 | 51.0 % | 81.0 % | – | – |
| tilt | dinov2 | 0.718 | 3.5 % | 33.5 % | – | – |
| tilt | weave | 1.000 | 98.5 % | 99.0 % | 91.5 % | 0.0 % |
| light | phash | 1.000 | 99.0 % | 99.5 % | – | – |
| light | dinov2 | 0.970 | 68.0 % | 93.5 % | – | – |
| light | weave | 0.986 | 94.5 % | 98.5 % | 88.0 % | 0.0 % |
| jpeg_blur | phash | 1.000 | 100.0 % | 100.0 % | – | – |
| jpeg_blur | dinov2 | 0.914 | 46.5 % | 77.5 % | – | – |
| jpeg_blur | weave | 0.983 | 98.0 % | 98.0 % | 68.5 % | 0.0 % |
| screen | phash | 0.957 | 29.0 % | 66.5 % | – | – |
| screen | dinov2 | 0.633 | 1.5 % | 14.5 % | – | – |
| screen | weave | 0.887 | 65.5 % | 73.5 % | 9.0 % | 0.0 % |
| all | phash | 0.605 | 0.5 % | 4.5 % | – | – |
| all | dinov2 | 0.552 | 1.5 % | 8.0 % | – | – |
| all | weave | 0.881 | 59.5 % | 80.5 % | 0.5 % | 0.0 % |

