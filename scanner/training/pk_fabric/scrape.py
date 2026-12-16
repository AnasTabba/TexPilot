"""Collect fabric-labelled product photos from the shops in stores.USABLE.

Polite: the same honest User-Agent, live robots.txt check, pacing and back-off as
training/textilenet/shop_scrape.py (catalogue pages paced together across shops, photos at most
one per ``gap`` seconds per shop, long waits on 429/503). Public product data only, no sign-in.
Photos are kept for this academic project only and never redistributed; manifest.csv keeps each
photo's product page and image address.

    python -m training.pk_fabric.scrape --out /kaggle/working/pk_shops
"""

from __future__ import annotations

import argparse
import csv
import io
import json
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


def scrape_store(
    store: str,
    out: Path,
    http: Polite,
    per_product: int,
    max_pages: int,
    max_images: int,
    max_side: int,
    deadline: float,
) -> tuple[list[dict], dict]:
    from PIL import Image

    d = out / store / "img"
    d.mkdir(parents=True, exist_ok=True)
    rows: list[dict] = []
    n_products, labelled = 0, Counter()
    for page in range(1, max_pages + 1):
        if time.time() > deadline:
            break
        raw = http.get(f"https://{store}/products.json?limit=250&page={page}", key="catalogue")
        try:
            products = json.loads(raw).get("products", []) if raw else []
        except ValueError:
            products = []
        if not products:
            break
        for p in products:
            n_products += 1
            lab = label(p)
            if lab is None:
                continue
            labelled[lab["fabric"]] += 1
            if lab["piece"] == "wrap":  # a dupatta or shawl alone: not a shirt crop
                continue
            if len(rows) >= max_images or time.time() > deadline:
                continue  # the catalogue is still read in full for the counts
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
    stats = {
        "store": store,
        "products_read": n_products,
        "products_labelled": sum(labelled.values()),
        "photos": len(rows),
        "labelled_products_per_fabric": dict(labelled.most_common()),
    }
    print(json.dumps(stats), flush=True)
    return rows, stats


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--stores", nargs="*", default=list(USABLE))
    ap.add_argument("--out", type=Path, default=Path("data/pk_shops"))
    ap.add_argument("--per-product", type=int, default=5)
    ap.add_argument("--max-pages", type=int, default=120)
    ap.add_argument("--max-images", type=int, default=7000, help="per shop")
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
            )
        except Exception as exc:  # noqa: BLE001 -- one shop failing must not lose the others
            print(f"{store} failed: {exc!r}", flush=True)
            results[store] = ([], {"store": store, "error": repr(exc)})

    threads = [threading.Thread(target=run, args=(s,)) for s in args.stores]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    rows = [r for s in args.stores for r in results.get(s, ([], {}))[0]]
    with open(args.out / "manifest.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    stats = [results[s][1] for s in args.stores if s in results]
    (args.out / "stats.json").write_text(json.dumps(stats, indent=1))
    # One tar per shop: Kaggle keeps a kernel's output, and thousands of loose files are slow.
    for s in args.stores:
        img = args.out / s / "img"
        if img.is_dir():
            with tarfile.open(args.out / f"{s}.tar", "w") as tar:
                tar.add(img, arcname=f"{s}/img")
            for p in img.iterdir():
                p.unlink()
            img.rmdir()
            (args.out / s).rmdir()
    print(f"{len(rows)} photos from {len(stats)} shops", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
