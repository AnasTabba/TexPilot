"""Collect fabric-labelled product photos from the shops in stores.USABLE.

Polite: the same honest User-Agent, live robots.txt check, pacing and back-off as
training/textilenet/shop_scrape.py (catalogue pages paced together across shops, photos at most
one per ``gap`` seconds per shop, long waits on 429/503). Public product data only, no sign-in.
Photos are kept for this academic project only and never redistributed; manifest.csv keeps each
photo's product page and image address.

Daily runs build on the last dataset (``--prev``): its photos are carried over, only products not
seen before are fetched, and each shop's photo budget goes to the rarest fabrics first.

    python -m training.pk_fabric.scrape --out /kaggle/working/pk_shops [--prev DIR]
"""

from __future__ import annotations

import argparse
import csv
import heapq
import io
import json
import shutil
import sys
import tarfile
import threading
import time
from collections import Counter
from pathlib import Path

from training.pk_fabric.labels import label
from training.pk_fabric.stores import USABLE
from training.textilenet import shop_scrape
from training.textilenet.shop_scrape import Polite

#: A generic research client: no person's name, address or account in the requests.
UA = "TexPilot-research/0.2 (academic fabric-type study; low rate)"

FIELDS = (
    "path",
    "store",
    "product_id",
    "title",
    "product_type",
    "url",
    "image_url",
    "image_index",
    "fabric",
    "uniform",
    "label_source",
    "piece",
)


def read_catalogue(store: str, http: Polite, max_pages: int, deadline: float) -> list[dict]:
    """Every product in the shop's public feed (paged, 250 per page)."""
    products: list[dict] = []
    for page in range(1, max_pages + 1):
        if time.time() > deadline:
            break
        raw = http.get(f"https://{store}/products.json?limit=250&page={page}", key="catalogue")
        try:
            batch = json.loads(raw).get("products", []) if raw else []
        except ValueError:
            batch = []
        if not batch:
            break
        products += batch
    return products


def by_rarity(candidates: list[tuple[dict, dict]], have: Counter):
    """Yield (product, label), always from the fabric with the fewest photos so far.

    ``have`` is updated by the caller as photos land, so the order adapts during the run."""
    queues: dict[str, list[tuple[dict, dict]]] = {}
    for p, lab in candidates:
        queues.setdefault(lab["fabric"], []).append((p, lab))
    for q in queues.values():
        q.reverse()  # pop() from the end keeps the shop's own order (newest first)
    heap = [(have[f], f) for f in queues]
    heapq.heapify(heap)
    while heap:
        n, f = heapq.heappop(heap)
        if n != have[f]:  # stale: photos were added since it was pushed
            heapq.heappush(heap, (have[f], f))
            continue
        yield queues[f].pop()
        if queues[f]:
            heapq.heappush(heap, (have[f], f))


def scrape_store(
    store: str,
    out: Path,
    http: Polite,
    per_product: int,
    max_pages: int,
    max_images: int,
    max_side: int,
    deadline: float,
    seen: set[str] | None = None,
    have: Counter | None = None,
    lock: threading.Lock | None = None,
) -> tuple[list[dict], dict]:
    """Photos of ``store``'s labelled products not in ``seen``, rarest fabrics first.

    ``have`` counts photos per fabric across all shops (previous runs included) and is shared
    between the shop threads under ``lock``."""
    from PIL import Image

    seen = seen if seen is not None else set()
    have = have if have is not None else Counter()
    lock = lock or threading.Lock()
    d = out / store / "img"
    d.mkdir(parents=True, exist_ok=True)
    rows: list[dict] = []
    products = read_catalogue(store, http, max_pages, deadline)
    labelled: Counter = Counter()
    candidates: list[tuple[dict, dict]] = []
    already = 0
    labels: dict[str, dict | None] = {}  # today's label of every product read
    for p in products:
        lab = label(p)
        labels[str(p["id"])] = lab
        if lab is None:
            continue
        labelled[lab["fabric"]] += 1
        if lab["piece"] == "wrap":  # a dupatta or shawl alone: not a shirt crop
            continue
        if f"{store}/{p['id']}" in seen:
            already += 1
            continue
        candidates.append((p, lab))
    for p, lab in by_rarity(candidates, have):
        if len(rows) >= max_images or time.time() > deadline:
            break
        for k, im in enumerate(p.get("images", [])[:per_product]):
            path = d / f"{p['id']}_{k}.jpg"
            src = im.get("src", "")
            if not src:
                continue
            if not path.exists():
                url = src + ("&" if "?" in src else "?") + f"width={max_side}"
                data = http.get(url, key=store, accept="image/jpeg,image/*;q=0.8")
                if not data:
                    continue
                try:
                    img = Image.open(io.BytesIO(data)).convert("RGB")
                    img.thumbnail((max_side, max_side))
                    img.save(path, quality=90)
                except Exception:  # noqa: BLE001 -- an undecodable image is skipped
                    continue
            with lock:
                have[lab["fabric"]] += 1
            rows.append(
                {
                    "path": path.relative_to(out).as_posix(),
                    "store": store,
                    "product_id": p["id"],
                    "title": p.get("title", ""),
                    "product_type": p.get("product_type", ""),
                    "url": f"https://{store}/products/{p.get('handle', '')}",
                    "image_url": src.split("?")[0],
                    "image_index": k,
                    "fabric": lab["fabric"],
                    "uniform": int(lab["uniform"]),
                    "label_source": lab["source"],
                    "piece": lab["piece"],
                }
            )
    new_per_fabric = Counter(r["fabric"] for r in rows)
    stats = {
        "store": store,
        "products_read": len(products),
        "products_labelled": sum(labelled.values()),
        "products_already_collected": already,
        "new_products_waiting": len(candidates),
        "photos": len(rows),
        "labelled_products_per_fabric": dict(labelled.most_common()),
        "new_photos_per_fabric": dict(new_per_fabric.most_common()),
    }
    print(json.dumps(stats), flush=True)
    stats["_labels"] = labels
    return rows, stats


def relabel(rows: list[dict], labels: dict[str, dict | None]) -> tuple[list[dict], Counter]:
    """Earlier rows of one shop with today's label rules applied, for products still listed.

    A product whose listing no longer yields one fabric is dropped; one no longer listed keeps
    its label."""
    kept, changes = [], Counter()
    for r in rows:
        pid = str(r["product_id"])
        if pid not in labels:
            kept.append(r)
            continue
        lab = labels[pid]
        if lab is None or lab["piece"] == "wrap":
            changes[f"{r['fabric']} -> dropped"] += 1
            continue
        if lab["fabric"] != r["fabric"]:
            changes[f"{r['fabric']} -> {lab['fabric']}"] += 1
        kept.append(
            r
            | {
                "fabric": lab["fabric"],
                "uniform": int(lab["uniform"]),
                "label_source": lab["source"],
                "piece": lab["piece"],
            }
        )
    return kept, changes


def newest(dirs: list[Path]) -> Path | None:
    """The collection folder whose manifest is the latest: every run writes the whole manifest,
    so the newest one covers all earlier photos (by totals.json's run tag, else by size)."""
    found = [d for d in dirs if (d / "manifest.csv").is_file()]
    if not found:
        return None

    def rank(d: Path):
        tag = ""
        if (d / "totals.json").is_file():
            tag = json.loads((d / "totals.json").read_text()).get("run_tag", "")
        return (tag, (d / "manifest.csv").stat().st_size)

    return max(found, key=rank)


def load_prev(prev: Path | None) -> list[dict]:
    if not prev or not (prev / "manifest.csv").is_file():
        return []
    with open(prev / "manifest.csv", newline="") as f:
        return list(csv.DictReader(f))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--stores", nargs="*", default=list(USABLE))
    ap.add_argument("--out", type=Path, default=Path("data/pk_shops"))
    ap.add_argument("--per-product", type=int, default=5)
    ap.add_argument("--max-pages", type=int, default=400)
    ap.add_argument("--max-images", type=int, default=7000, help="new photos per shop per run")
    ap.add_argument(
        "--prev", type=Path, nargs="*", default=[], help="earlier runs' pk_shops folders"
    )
    ap.add_argument("--copy", action="store_true", help="copy earlier photos into this output too")
    ap.add_argument("--max-side", type=int, default=1024)
    ap.add_argument("--gap", type=float, default=2.0, help="seconds between a shop's requests")
    ap.add_argument("--hours", type=float, default=10.5, help="stop starting new work after")
    args = ap.parse_args(argv)
    unknown = [s for s in args.stores if s not in USABLE]
    if unknown:
        raise SystemExit(f"not in stores.USABLE (unchecked): {unknown}")
    shop_scrape.UA = UA  # Polite reads the module's UA for robots.txt and every request
    http = Polite(gap=args.gap)
    deadline = time.time() + args.hours * 3600
    results: dict[str, tuple[list[dict], dict]] = {}
    args.out.mkdir(parents=True, exist_ok=True)
    base = newest(list(args.prev))
    prev_rows = load_prev(base)
    seen = {f"{r['store']}/{r['product_id']}" for r in prev_rows}
    have = Counter(r["fabric"] for r in prev_rows)
    lock = threading.Lock()
    run_tag = time.strftime("%Y%m%d-%H%M", time.gmtime())
    print(f"building on {len(prev_rows)} photos listed in {base}", flush=True)
    if prev_rows and args.copy:  # this output then holds the whole dataset by itself
        for d in args.prev:
            for t in sorted(d.glob("*.tar")):
                shutil.copy(t, args.out / t.name)

    def run(store: str) -> None:
        try:
            results[store] = scrape_store(
                store,
                args.out,
                http,
                args.per_product,
                args.max_pages,
                args.max_images,
                args.max_side,
                deadline,
                seen,
                have,
                lock,
            )
        except Exception as exc:  # noqa: BLE001 -- one shop failing must not lose the others
            print(f"{store} failed: {exc!r}", flush=True)
            results[store] = ([], {"store": store, "error": repr(exc)})

    threads = [threading.Thread(target=run, args=(s,)) for s in args.stores]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    new_rows = [r for s in args.stores for r in results.get(s, ([], {}))[0]]
    # Apply today's label rules to earlier photos of products the shops still list.
    carried, relabelled = [], Counter()
    for store in dict.fromkeys(r["store"] for r in prev_rows):
        mine = [{k: r.get(k, "") for k in FIELDS} for r in prev_rows if r["store"] == store]
        labels = results.get(store, ([], {}))[1].get("_labels")
        if labels:
            mine, changes = relabel(mine, labels)
            relabelled += changes
        carried += mine
    rows = carried + new_rows
    with open(args.out / "manifest.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    for s in args.stores:
        if s in results:
            results[s][1].pop("_labels", None)
    stats = [results[s][1] for s in args.stores if s in results]
    (args.out / "stats.json").write_text(json.dumps(stats, indent=1))
    totals = {
        "run_tag": run_tag,
        "photos_total": len(rows),
        "photos_new": len(new_rows),
        "photos_carried_over": len(carried),
        "self_contained": bool(args.copy or not prev_rows),
        "photos_relabelled": dict(relabelled.most_common()),
        "products_total": len({(r["store"], str(r["product_id"])) for r in rows}),
        "photos_per_fabric": dict(Counter(r["fabric"] for r in rows).most_common()),
        "new_photos_per_fabric": dict(Counter(r["fabric"] for r in new_rows).most_common()),
        "photos_per_store": dict(Counter(r["store"] for r in rows).most_common()),
    }
    (args.out / "totals.json").write_text(json.dumps(totals, indent=1))
    # One tar per shop and run: Kaggle keeps a kernel's output, and loose files are slow.
    for s in args.stores:
        img = args.out / s / "img"
        if img.is_dir() and any(img.iterdir()):
            with tarfile.open(args.out / f"{s}__{run_tag}.tar", "w") as tar:
                tar.add(img, arcname=f"{s}/img")
        if img.is_dir():
            for p in img.iterdir():
                p.unlink()
            img.rmdir()
            (args.out / s).rmdir()
    print(f"{len(new_rows)} new photos from {len(stats)} shops; {len(rows)} in all", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
