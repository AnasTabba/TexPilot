# Fabric-presence gate (scanner/services/vision/fabric_presence.npz)

Logistic regression on scanner-v8's DINOv2 vector. Everything here runs from `scanner/` with the ML venv
(torch, timm, scikit-learn) and writes only to the gitignored `scanner/data/fabric_presence/`.
`FYP_SCANNER` points at a checkout that has `models/scanner-v8/` (default: this checkout).

**Rerun (round 3).** Needs the round-2 manifests (`seed-`, `coco-train-`, `textile-selected.json`, see `round2/`),
the Open Images label and box CSVs in `data/fabric_presence/wild/oi/`, and the Kaggle sets named in `build_wild.py`
under `wild/kaggle/`.

```bash
python training/fabric_presence/build_wild.py frames   # video frames from the Kaggle factory clips
python training/fabric_presence/build_wild.py select   # download, pick and label the wild photos
python training/fabric_presence/embed.py wild          # DINOv2 vectors, cached by SHA-256
python training/fabric_presence/fit.py split           # group by near-duplicate cluster, 60/20/20
python training/fabric_presence/fit.py fit             # grid on train, cutoff on val, writes the .npz
python training/fabric_presence/fit.py test            # once, after the cutoff is frozen
python training/fabric_presence/smoke.py               # six requests against a scanner on :8001
```

`round2/` holds the scripts that built the round-2 manifests (`prepare.py` seed, DeepFashion2, WFDD, COCO;
`textile.py` and `crop_textile.py` TextileNet crops). `textile.py` reads a Kaggle download URL saved in
`kg.headers`, which expires. Labelling rule and data are described in `scanner/docs/results.md`.
