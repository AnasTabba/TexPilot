"""Fine-tune the last blocks of the scanner's encoder on the fabric-type crops (GPU, Kaggle).

The linear head in train.py reads frozen encoder features, and its mix-ups (lawn and cambric,
khaddar and karandi, organza and net) are between fabrics the frozen features barely separate.
This unfreezes the last ``blocks`` transformer blocks, the final norm and SigLIP's attention pool,
puts a new linear layer on top, and trains them on the training crops (mirrored and re-cropped at
random), choosing the epoch by validation product macro F1. Same product split and test products
as the linear head, so the two are compared on the same photos.

Serving it needs the tuned blocks as well as the head: a second encoder pass for fabric type, or a
new shared encoder that the other heads would have to be retrained on.
"""

from __future__ import annotations

import json
import math
import time
from pathlib import Path

import numpy as np


def class_weights(y: np.ndarray, n: int) -> np.ndarray:
    """1/sqrt(frequency), mean 1: rare fabrics count more without drowning the common ones."""
    counts = np.bincount(y, minlength=n).astype(float)
    w = np.where(counts > 0, 1.0 / np.sqrt(np.maximum(counts, 1)), 0.0)
    return w * (counts > 0).sum() / w.sum()


def trainable_names(model, blocks: int) -> list[str]:
    """Parameter names to train: the last ``blocks`` blocks, the final norms and the pool."""
    depth = len(model.blocks)
    keep = tuple(f"blocks.{i}." for i in range(depth - blocks, depth))
    keep += ("norm.", "fc_norm.", "attn_pool.", "head_drop.")
    return [n for n, _ in model.named_parameters() if n.startswith(keep)]


def run(
    model,
    meta: dict,
    paths: list[Path],
    y: np.ndarray,
    split: np.ndarray,
    keys: list[str],
    n: int,
    classes: list[str],
    settings: dict,
    out: Path,
    init: tuple[np.ndarray, np.ndarray] | None = None,
) -> dict:
    """``init`` is the linear head (W, b) on the frozen features: the tuned head starts there."""
    import torch
    from PIL import Image
    from torch.utils.data import DataLoader, Dataset

    from services.vision.backbone import pool_features, preprocess
    from training.pk_fabric.train import (
        by_product,
        confusion,
        macro_f1,
        scores,
        threshold_for,
        top_mixups,
    )

    cfg = {"blocks": 6, "epochs": 3, "lr": 2e-5, "head_lr": 1e-3, "batch": 32, "hours": 4.0}
    cfg |= dict(settings.get("finetune") or {})
    t0 = time.time()
    torch.manual_seed(0)
    rng = np.random.default_rng(0)

    model = model.float()
    names = set(trainable_names(model, int(cfg["blocks"])))
    for name, p in model.named_parameters():
        p.requires_grad = name in names
    dev = next(model.parameters()).device
    with torch.no_grad():
        dim = pool_features(
            model, torch.zeros(1, 3, meta["img_size"], meta["img_size"], device=dev)
        )
    dim = dim.shape[1]

    class Net(torch.nn.Module):
        def __init__(self, enc):
            super().__init__()
            self.enc = enc
            self.fc = torch.nn.Linear(dim, n)

        def forward(self, x):
            return self.fc(pool_features(self.enc, x))

    net = Net(model).cuda()
    if init is not None:  # start from the linear head, so tuning only has to improve on it
        with torch.no_grad():
            net.fc.weight.copy_(torch.as_tensor(init[0], dtype=torch.float32))
            net.fc.bias.copy_(torch.as_tensor(np.maximum(init[1], -30.0), dtype=torch.float32))
    run_net = torch.nn.DataParallel(net) if torch.cuda.device_count() > 1 else net

    class Crops(Dataset):
        def __init__(self, idx, train):
            self.idx, self.train = idx, train

        def __len__(self):
            return len(self.idx)

        def __getitem__(self, j):
            i = self.idx[j]
            arr = np.asarray(Image.open(paths[i]).convert("RGB"))
            if self.train:
                r = np.random.default_rng()
                if r.random() < 0.5:
                    arr = arr[:, ::-1]
                h, w = arr.shape[:2]
                s = r.uniform(0.7, 1.0)
                ch, cw = max(32, int(h * s)), max(32, int(w * s))
                y0, x0 = r.integers(0, h - ch + 1), r.integers(0, w - cw + 1)
                arr = np.ascontiguousarray(arr[y0 : y0 + ch, x0 : x0 + cw])
            x = preprocess(arr, meta["mean"], meta["std"], meta["img_size"], meta["crop_pct"])
            return torch.from_numpy(x), int(y[i])

    tr = np.flatnonzero(split == "train")
    va = np.flatnonzero(split == "val")
    te = np.flatnonzero(split == "test")
    bs = int(cfg["batch"])
    weights = torch.tensor(class_weights(y[tr], n), dtype=torch.float32).cuda()
    loss_fn = torch.nn.CrossEntropyLoss(weight=weights, label_smoothing=0.1)
    params = [
        {"params": [p for nm, p in net.enc.named_parameters() if nm in names], "lr": cfg["lr"]},
        {"params": net.fc.parameters(), "lr": cfg["head_lr"]},
    ]
    opt = torch.optim.AdamW(params, weight_decay=0.05)
    steps = int(cfg["epochs"]) * math.ceil(len(tr) / bs)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt,
        lambda s: min(1.0, (s + 1) / 200) * 0.5 * (1 + math.cos(math.pi * min(s, steps) / steps)),
    )
    scaler = torch.amp.GradScaler("cuda")

    def predict(idx) -> np.ndarray:
        net.eval()
        out_p = []
        loader = DataLoader(Crops(idx, False), batch_size=bs * 2, num_workers=4)
        with torch.no_grad(), torch.autocast("cuda", dtype=torch.float16):
            for x, _ in loader:
                out_p.append(torch.softmax(run_net(x.cuda()).float(), 1).cpu().numpy())
        return np.concatenate(out_p)

    def product_f1(probs, idx) -> float:
        pp, order = by_product(probs, [keys[i] for i in idx])
        first = {keys[i]: int(y[i]) for i in idx}
        return macro_f1(np.array([first[k] for k in order]), pp.argmax(1), n)[0]

    best, history, deadline = None, [], t0 + float(cfg["hours"]) * 3600
    for epoch in range(int(cfg["epochs"])):
        net.train()
        model.eval()  # keep dropout and the frozen blocks as served; only the tuned part learns
        order = rng.permutation(tr)
        loader = DataLoader(
            Crops(order, True), batch_size=bs, num_workers=4, shuffle=False, drop_last=True
        )
        seen, total = 0, 0.0
        for step, (x, t) in enumerate(loader):
            with torch.autocast("cuda", dtype=torch.float16):
                loss = loss_fn(run_net(x.cuda()).float(), t.cuda())
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.unscale_(opt)
            torch.nn.utils.clip_grad_norm_([p for g in params for p in g["params"]], 1.0)
            scaler.step(opt)
            scaler.update()
            sched.step()
            seen, total = seen + len(t), total + float(loss) * len(t)
            if step % 200 == 0:
                print(
                    f"fine-tune epoch {epoch + 1} step {step}: loss {total / max(seen, 1):.3f}, "
                    f"{(time.time() - t0) / 60:.0f} min",
                    flush=True,
                )
            if time.time() > deadline:
                break
        pv = predict(va)
        f1 = product_f1(pv, va)
        history.append({"epoch": epoch + 1, "train_loss": total / max(seen, 1), "val_f1": f1})
        print(f"fine-tune epoch {epoch + 1}: val product macro F1 {f1:.4f}", flush=True)
        if best is None or f1 > best[0]:
            state = {k: v.detach().cpu().clone() for k, v in net.state_dict().items()
                     if k.startswith("fc.") or k.removeprefix("enc.") in names}  # fmt: skip
            best = (f1, epoch + 1, state, pv)
        if time.time() > deadline:
            print("fine-tune: time budget reached", flush=True)
            break

    f1, epoch, state, pv = best
    net.load_state_dict(state, strict=False)
    pvp, ov = by_product(pv, [keys[i] for i in va])
    first = {keys[i]: int(y[i]) for i in va}
    thr = threshold_for(pvp, np.array([first[k] for k in ov]))
    pc = predict(te)
    pp, ot = by_product(pc, [keys[i] for i in te])
    label_of = {keys[i]: int(y[i]) for i in te}
    yt = np.array([label_of[k] for k in ot])
    result = {
        "config": cfg,
        "epoch": epoch,
        "val_product_macro_f1": f1,
        "history": history,
        "threshold": thr,
        "crop": scores(pc, y[te], n),
        "product": scores(pp, yt, n, thr),
        "mixups": top_mixups(confusion(pp, yt, n), classes),
        "minutes": round((time.time() - t0) / 60, 1),
    }
    from safetensors.torch import save_file

    d = out / "model" / "local_fabric_pk_ft"
    d.mkdir(parents=True, exist_ok=True)
    save_file({k: v.float().contiguous() for k, v in state.items()}, str(d / "tuned.safetensors"))
    (d / "head.json").write_text(
        json.dumps(
            {"classes": classes, "threshold": thr, "tuned_blocks": int(cfg["blocks"]),
             "trainable": sorted(names), "base_meta": meta,
             "note": "tuned encoder blocks + pool (enc.*) and linear layer (fc.*)"},
            indent=1,
        )
    )  # fmt: skip
    return result
