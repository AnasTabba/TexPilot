"""Write DATASET_CARD.md from the builder's stats.json (the card holds no number stats lacks)."""

from __future__ import annotations

from pathlib import Path

from training.fault.dataset.labels import CLASS_DESCRIPTIONS, UNIFIED_CLASSES

CARD_NAME = "DATASET_CARD.md"


def _yn(v) -> str:
    return "yes" if v else "no"


def _table(headers: list[str], rows: list[list]) -> list[str]:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    for r in rows:
        out.append("| " + " | ".join(str(c).replace("|", "/") for c in r) + " |")
    return out


def category_rows(stats: dict) -> list[list]:
    rows = []
    for cat, c in sorted(stats.get("categories", {}).items()):
        cls = c.get("classes", {})
        train = sum(n for k, n in cls.items() if k.startswith("train/"))
        test_good = cls.get("test/good", 0)
        real_def = sum(
            n
            for k, n in cls.items()
            if k.startswith("test/") and k[5:] not in ("good",) and not k[5:].startswith("synth_")
        )
        synth = sum(n for k, n in cls.items() if k.startswith("test/synth_"))
        rows.append(
            [
                cat,
                c.get("source", ""),
                _yn(c.get("eval_only")),
                train,
                test_good,
                real_def,
                synth,
                c.get("splits", {}).get("synth_base", 0),
            ]
        )
    return rows


def hard_negative_lines(stats: dict) -> list[str]:
    """What the clean-fabric (hard-negative) sources are for, how they were capped, and which
    of them forbid commercial use."""
    srcs = stats.get("sources", {})
    hn = {k: v for k, v in srcs.items() if v.get("kind") == "hard_negative"}
    if not hn:
        return []
    cap = stats.get("config", {}).get("hard_negative_cap")
    L = [
        "Hard negatives (kind `hard_negative`): clean fabric photos only, no defects. They give "
        "good-only categories (train/good + test/good, plus synthetic defects on held-out "
        "bases) so the model learns that unfamiliar or patterned fabric is not a defect. Each "
        "such source is capped at "
        + (f"{cap} images" if cap else "no limit")
        + " at index time, round-robin over its fabrics in a seeded sha1 order.",
        "",
    ]
    for sid, v in sorted(hn.items()):
        note = []
        if v.get("hard_negative_capped_to"):
            note.append(f"capped from {v.get('raw_items', 0)} to {v['hard_negative_capped_to']}")
        if not v.get("commercial_ok"):
            note.append(f"NON-COMMERCIAL ({v.get('licence', '')})")
        if v.get("status") != "indexed":
            note.append(f"status {v.get('status', 'not used')}")
        L.append(f"- **{sid}**: " + ("; ".join(note) if note else "used as is") + ".")
    return L + [""]


def caps_lines(stats: dict) -> list[str]:
    rows = []
    for sid, v in sorted(stats.get("sources", {}).items()):
        for key, what in (("capped_good", "good"), ("capped_defect", "defect")):
            if v.get(key):
                cap = v.get("good_cap" if what == "good" else "defect_cap")
                rows.append([sid, what, cap, v[key]])
    if not rows:
        return []
    return (
        [
            "Per-source caps applied after dedupe (round-robin over categories and classes, seeded "
            "sha1 order), so no single large source dominates the mix:",
            "",
        ]
        + _table(["source", "images", "cap", "dropped"], rows)
        + [""]
    )


def render(stats: dict) -> str:
    t = stats.get("totals", {})
    cfg = stats.get("config", {})
    srcs = stats.get("sources", {})
    used = {k: v for k, v in srcs.items() if v.get("status") == "indexed"}
    nc = [v["name"] for v in used.values() if not v.get("commercial_ok")]
    L: list[str] = ["# TexPilot fabric-defect dataset", ""]
    L += [
        "Built by `python -m training.fault.dataset.build` for one-class fabric anomaly detection "
        "(train on good images only, per fabric category). MVTec-AD folder layout, readable by "
        "`training.fault.data.index_mvtec_layout`.",
        "",
        "## Summary",
        "",
    ]
    L += _table(
        [
            "images",
            "real good",
            "real defect",
            "synthetic",
            "phone copies",
            "train",
            "test",
            "categories",
            "masks",
        ],
        [
            [
                t.get("images", 0),
                t.get("real_good", 0),
                t.get("real_defect", 0),
                t.get("synthetic", 0),
                t.get("phone", 0),
                t.get("train", 0),
                t.get("test", 0),
                t.get("categories", 0),
                t.get("masks", 0),
            ]
        ],
    )
    L += [
        "",
        f"Seed {cfg.get('seed')}, max side {cfg.get('max_side')} px, "
        f"synthetic per category {cfg.get('synthetic_per_category')}, "
        f"phone copies per train image {cfg.get('phone_copies')}"
        + (
            f", limited to {cfg['limit_per_source']} items per source (smoke build)"
            if cfg.get("limit_per_source")
            else ""
        )
        + ".",
        "",
        "## Intended use and licence",
        "",
        "Academic final-year-project research (training and evaluating the TexPilot fault "
        "scanner). "
        + (
            "**Non-commercial only**: it includes sources whose licence forbids commercial use ("
            + ", ".join(nc)
            + "). "
            if nc
            else "All included sources allow commercial use, but check each licence below. "
        )
        + "Do not redistribute the built dataset: several sources forbid derivatives or require "
        "share-alike, so share the build recipe (this card + the builder) and let others fetch "
        "the sources themselves. Cite every source used.",
        "",
        "## Sources",
        "",
    ]
    rows = []
    for sid, v in sorted(srcs.items(), key=lambda kv: (-kv[1].get("priority", 0), kv[0])):
        rows.append(
            [
                sid,
                v.get("name", ""),
                v.get("licence", ""),
                _yn(v.get("academic_ok")),
                _yn(v.get("commercial_ok")),
                v.get("status", ""),
                v.get("kind", "defect"),
                v.get("raw_items", 0),
                v.get("loaded", 0),
                v.get("after_dedupe", v.get("kept", 0)),
                v.get("kept", 0),
                v.get("priority", ""),
            ]
        )
    L += _table(
        [
            "id",
            "name",
            "licence",
            "academic",
            "commercial",
            "status",
            "kind",
            "raw items",
            "loaded",
            "after dedupe",
            "kept after caps",
            "priority",
        ],
        rows,
    )
    L += [""] + hard_negative_lines(stats) + caps_lines(stats)
    L += ["", "Citations:", ""]
    for sid, v in sorted(srcs.items()):
        if v.get("citation"):
            L.append(
                f"- **{sid}**: {v['citation']}"
                + (f" ({v['homepage']})" if v.get("homepage") else "")
            )
    L += ["", "Raw layout and what was verified about it:", ""]
    for sid, v in sorted(srcs.items()):
        size = f" Download: {v['size_note']}." if v.get("size_note") else ""
        L.append(
            f"- **{sid}**: {v.get('layout', '')}. Verified: {v.get('verified', '') or 'no'}." + size
        )
    L += ["", "## Counts per category", ""]
    L += _table(
        [
            "category",
            "source",
            "eval only",
            "train good",
            "test good",
            "test real defect",
            "test synthetic",
            "synth_base (held out)",
        ],
        category_rows(stats),
    )
    L += ["", "## Counts per source, split and class (real images only)", ""]
    prow = []
    for src, splits in stats.get("per_source", {}).items():
        for split, classes in sorted(splits.items()):
            for cls, n in sorted(classes.items()):
                prow.append([src, split, cls, n])
    L += _table(["source", "split", "class", "images"], prow)
    L += ["", "## Label scheme", ""]
    L += _table(["folder", "covers"], [[c, CLASS_DESCRIPTIONS[c]] for c in UNIFIED_CLASSES])
    L += ["", "Source names mapped in this build:", ""]
    mrows = []
    for src, m in stats.get("label_mapping", {}).items():
        for raw, uni in m.items():
            mrows.append([src, raw, uni])
    L += _table(["source", "source class", "unified class"], mrows)
    fb = stats.get("label_fallbacks", {})
    L += [""]
    if fb:
        L += ["Names no table knew (mapped to `other`):", ""]
        L += _table(
            ["source", "name", "images"],
            [[s, raw, n] for s, m in fb.items() for raw, n in m.items()],
        )
    else:
        L += ["No source name fell back to `other`."]
    d = stats.get("duplicates", {})
    L += [
        "",
        "## Split rules",
        "",
        "- Category = `<source>__<fabric>`. Every good image is in exactly one split.",
        f"- Good images: {round(100 * (1 - cfg.get('test_fraction', 0.3)))}% train / "
        f"{round(100 * cfg.get('test_fraction', 0.3))}% test, ordered by a seeded hash of the "
        "pixel sha1 (stable across reruns).",
        f"- A category with fewer than {cfg.get('min_good')} good images is **eval only**: all "
        "its good images are in test and its train/good folder is empty. Eval-only: "
        + (", ".join(stats.get("eval_only", [])) or "none")
        + ".",
        "- Every real defect is in test. A calibration split is carved from train at load time "
        "by `training/fault/data.py`, so the builder writes only train/test.",
        "- Long AITEX-style strips (aspect >= 4) are cut into square crops; a defect crop holds "
        ">= 16 mask pixels, crops of defect strips without mask pixels are dropped.",
        "",
        "## Duplicates",
        "",
        f"Removed {d.get('removed', 0)} images ({d.get('exact', 0)} exact pixel duplicates, "
        f"{d.get('near', 0)} near duplicates: a candidate from dHash or pHash hamming <= "
        f"{cfg.get('dedupe', {}).get('max_hamming')} or a texture search, confirmed by a "
        "Laplacian-texture correlation (32 px grey thumbnail) >= "
        f"{cfg.get('dedupe', {}).get('min_corr')}). The copy from the higher-priority source is "
        f"kept. Label conflicts (good vs defect copy of one image): {d.get('label_conflicts', 0)}."
        " Every removal is listed in `duplicates.csv`.",
        "",
    ]
    if d.get("by_source_pair"):
        L += _table(
            ["removed from -> kept in", "images"], [[k, v] for k, v in d["by_source_pair"].items()]
        )
        L += [""]
    s = stats.get("synthetic", {})
    L += [
        "## Synthetic defects",
        "",
        f"{s.get('total', 0)} synthetic defects (`test/synth_<class>/`, with masks), drawn by "
        "`training/fault/dataset/synth.py` on good images held out of train as `synth_base` "
        "(listed in the manifest, not written as images), so no synthetic image is a near copy "
        "of a train or test image. They measure recall on defect kinds the real sets lack; "
        "report them apart from real defects.",
    ]
    if s.get("per_class"):
        L += [""] + _table(["class", "images"], [[k, v] for k, v in s["per_class"].items()])
    if s.get("skipped_reason"):
        L += ["", f"Not generated: {s['skipped_reason']}."]
    if s.get("categories_without_bases"):
        L += [
            "",
            "No synthetic defects (too few good images to hold any out): "
            + ", ".join(s["categories_without_bases"])
            + ".",
        ]
    p = stats.get("phone", {})
    L += [
        "",
        "## Phone-capture copies",
        "",
        f"{p.get('images', 0)} images made by `training/fault/dataset/phone_aug.py` (blur, glare, "
        "perspective, JPEG, low light, noise, white-balance shift): "
        f"{p.get('train_copies', 0)} extra train copies (`train/good/<id>_ph<k>.png`) and "
        f"{p.get('phone_category_images', 0)} images in the parallel `<category>__phone` "
        "categories, which hold one phone-style copy of every train and test image of the clean "
        "category (masks warped with the image). Train on a clean category, evaluate on both "
        "to report clean vs phone conditions.",
    ]
    if p.get("skipped_reason"):
        L += ["", f"Not generated: {p['skipped_reason']}."]
    sk = stats.get("skipped", {})
    L += [
        "",
        "## Files",
        "",
        "- `<category>/train/good/`, `<category>/test/<class>/`, "
        "`<category>/ground_truth/<class>/<id>_mask.png` (binary 0/255, same size as the image)",
        "- `manifest.csv`: id, path, source, category, label (0 good / 1 defect), source_class, "
        "unified_class, split (train / test / synth_base), synthetic, phone_aug, sha1 (of the "
        "decoded RGB pixels), dhash, orig_path (raw file, `#crop=x0,y0,x1,y1` for crops), "
        "licence, width, height, mask",
        "- `stats.json`: every number in this card; `duplicates.csv`: removed duplicates",
        "",
        "## Known limitations",
        "",
        "- Public sets are lab or line-scan captures; the phone copies only approximate a phone "
        "in a factory. Add the team's own photos (`RAW/factory/`) for a real-world test.",
        "- Some sources have no pixel masks (class-folder sets); their defects carry no mask, so "
        "pixel metrics only cover images that have one.",
        "- Class mapping is many-to-one and partly a judgement call (see the table above); "
        "WFDD's grid_cloth, pink_flower and yellow_cloth only say `defect` (-> `other`).",
        "- Mixed-source sets (Mendeley 663j22s43c) are grouped into categories by image size, "
        "which approximates but does not guarantee one fabric per category.",
        "- Skipped while building: "
        + (", ".join(f"{k} {v}" for k, v in sk.items()) if sk else "nothing")
        + ".",
        "",
    ]
    return "\n".join(L)


def write_card(out_dir: Path, stats: dict) -> Path:
    path = Path(out_dir) / CARD_NAME
    path.write_text(render(stats))
    return path
