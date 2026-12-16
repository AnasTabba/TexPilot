# Replay study: reused fabric photos

Run 2026-12-16T17:39:45+00:00, commit `11cc18d10f929be85ec886d8207960e6a421dd7b`, 40 photos per category, full; 82.0 min.

Weave cut-off chosen on MVTec AD textures: 155 agreeing features (at most 0.1% of honest pairs flagged there). Per-fabric cut-off: 1 x the most features any two different stored photos of that fabric share (at least 12), the factor chosen on MVTec AD the same way.

## MVTEC (development, cut-off chosen here), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught, one cut-off | Honest flagged, one cut-off | Caught, per-fabric cut-off | Honest flagged, per-fabric |
|---|---|---|---|---|---|---|---|---|
| crop | phash | 0.602 | 0.0 % | 7.5 % | – | – | – | – |
| crop | dinov2 | 0.740 | 8.0 % | 34.5 % | – | – | – | – |
| crop | weave | 1.000 | 91.0 % | 99.5 % | 93.5 % | 0.1 % | 52.5 % | 0.0 % |
| turn_zoom | phash | 0.727 | 15.0 % | 26.0 % | – | – | – | – |
| turn_zoom | dinov2 | 0.626 | 5.5 % | 20.5 % | – | – | – | – |
| turn_zoom | weave | 0.999 | 89.0 % | 98.0 % | 92.5 % | 0.1 % | 75.5 % | 0.0 % |
| tilt | phash | 0.940 | 46.0 % | 71.0 % | – | – | – | – |
| tilt | dinov2 | 0.687 | 4.0 % | 31.0 % | – | – | – | – |
| tilt | weave | 1.000 | 97.5 % | 99.0 % | 90.0 % | 0.1 % | 88.5 % | 0.0 % |
| light | phash | 1.000 | 100.0 % | 100.0 % | – | – | – | – |
| light | dinov2 | 0.976 | 67.5 % | 96.5 % | – | – | – | – |
| light | weave | 1.000 | 99.5 % | 100.0 % | 100.0 % | 0.2 % | 99.5 % | 0.0 % |
| jpeg_blur | phash | 1.000 | 100.0 % | 100.0 % | – | – | – | – |
| jpeg_blur | dinov2 | 0.989 | 77.0 % | 95.5 % | – | – | – | – |
| jpeg_blur | weave | 1.000 | 99.5 % | 100.0 % | 99.5 % | 0.1 % | 74.0 % | 0.0 % |
| screen | phash | 0.899 | 27.0 % | 56.5 % | – | – | – | – |
| screen | dinov2 | 0.660 | 3.0 % | 23.0 % | – | – | – | – |
| screen | weave | 0.991 | 75.5 % | 87.0 % | 77.5 % | 0.1 % | 34.0 % | 0.0 % |
| all | phash | 0.565 | 0.0 % | 4.0 % | – | – | – | – |
| all | dinov2 | 0.557 | 1.0 % | 9.0 % | – | – | – | – |
| all | weave | 0.979 | 67.0 % | 85.5 % | 42.0 % | 0.0 % | 20.0 % | 0.0 % |

## WFDD (held-out test), mean over categories

| Alteration | Method | AUROC | Caught at 0.1 % false flags | Top-1 source | Caught, one cut-off | Honest flagged, one cut-off | Caught, per-fabric cut-off | Honest flagged, per-fabric |
|---|---|---|---|---|---|---|---|---|
| crop | phash | 0.655 | 1.9 % | 11.9 % | – | – | – | – |
| crop | dinov2 | 0.776 | 6.9 % | 35.6 % | – | – | – | – |
| crop | weave | 0.999 | 88.1 % | 98.8 % | 96.2 % | 0.2 % | 42.5 % | 0.0 % |
| turn_zoom | phash | 0.825 | 14.4 % | 30.6 % | – | – | – | – |
| turn_zoom | dinov2 | 0.650 | 3.8 % | 24.4 % | – | – | – | – |
| turn_zoom | weave | 0.980 | 83.8 % | 93.8 % | 88.8 % | 0.4 % | 51.3 % | 0.0 % |
| tilt | phash | 0.986 | 36.9 % | 81.2 % | – | – | – | – |
| tilt | dinov2 | 0.697 | 3.8 % | 27.5 % | – | – | – | – |
| tilt | weave | 1.000 | 83.8 % | 99.4 % | 93.8 % | 0.4 % | 51.2 % | 0.0 % |
| light | phash | 1.000 | 79.4 % | 99.4 % | – | – | – | – |
| light | dinov2 | 0.953 | 62.5 % | 91.2 % | – | – | – | – |
| light | weave | 0.961 | 71.9 % | 93.8 % | 88.8 % | 0.7 % | 66.9 % | 0.0 % |
| jpeg_blur | phash | 1.000 | 83.1 % | 99.4 % | – | – | – | – |
| jpeg_blur | dinov2 | 0.920 | 50.6 % | 81.2 % | – | – | – | – |
| jpeg_blur | weave | 0.979 | 91.2 % | 97.5 % | 83.1 % | 0.8 % | 49.4 % | 0.0 % |
| screen | phash | 0.952 | 35.0 % | 66.9 % | – | – | – | – |
| screen | dinov2 | 0.633 | 2.5 % | 17.5 % | – | – | – | – |
| screen | weave | 0.899 | 51.9 % | 76.2 % | 46.9 % | 0.1 % | 25.0 % | 0.1 % |
| all | phash | 0.569 | 1.9 % | 6.9 % | – | – | – | – |
| all | dinov2 | 0.547 | 0.6 % | 6.2 % | – | – | – | – |
| all | weave | 0.875 | 44.4 % | 78.8 % | 5.6 % | 0.0 % | 21.9 % | 0.0 % |

