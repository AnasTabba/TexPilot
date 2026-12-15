"""Roll inspection: from fault boxes on photos to a graded, explained roll.

    scale.py        pixels to millimetres (fixed rig frame size, or the printed card)
    fourpoint.py    ASTM D5430 Option A (the four-point system) on measured defects
    roll.py         frames placed along the roll, duplicates merged, running defects joined,
                    coverage, points per linear yard, points per 100 sq yd with an interval
    attribution.py  which machine or process the pattern points to, with a chance-level test
    simulate.py     synthetic rolls with known causes, for tests and scripts/eval_roll.py

Design and evaluation: scanner/docs/DEPTH.md. Wire contract: services/inspection/schemas.py
(additive to the app contract; served by services/api/roll.py).
"""
