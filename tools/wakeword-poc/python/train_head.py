"""
Trains the small 'orbit' head on openWakeWord embeddings (numpy only, seeded).
  .venv/bin/python -I python/train_head.py models/oww-train models/oww-head.json
Windows of 16 consecutive 80 ms embeddings; a window is positive when it ends shortly after the
end of the word in a positive clip, and negative everywhere else (negative speech, near-miss words,
silence/noise before and long after the word).
"""
import json
import sys
from pathlib import Path

import numpy as np

HEAD = 16
DIM = 96
HIDDEN = 64
SEED = 7

src = Path(sys.argv[1])
dst = Path(sys.argv[2])
# shards written by scripts/oww-extract.ts: index-K.json + features-K.f32
clips_all, raws, base = [], [], 0
silence = None
for idx_file in sorted(src.glob("index-*.json")):
    part = json.loads(idx_file.read_text())
    silence = np.array(part["silence"], dtype=np.float32)
    feats = np.fromfile(src / idx_file.name.replace("index-", "features-").replace(".json", ".f32"), dtype=np.float32).reshape(-1, DIM)
    for c in part["clips"]:
        c["offset"] += base
        clips_all.append(c)
    raws.append(feats)
    base += len(feats)
index = {"clips": clips_all}
raw = np.concatenate(raws)
rng = np.random.default_rng(SEED)

windows, labels, weights, clip_ids = [], [], [], []
for ci, c in enumerate(index["clips"]):
    emb = raw[c["offset"] : c["offset"] + c["n"]]
    emb = np.concatenate([np.tile(silence, (HEAD - 1, 1)), emb])  # prime like the detector does
    # embedding i (0-based, after priming) ends at (i + 1) * 80 ms of audio
    for i in range(c["n"]):
        end_ms = (i + 1) * 80
        if c["kind"] == "positive":
            d = end_ms - c["speechEndMs"]
            if -80 <= d <= 400:
                y, w = 1, 1.0
            elif end_ms < c["speechStartMs"] + 150 or d > 1000:
                y, w = 0, 0.3  # silence / noise only
            else:
                continue  # inside the word or just after: ambiguous
        elif c["kind"] == "near-miss":
            y, w = 0, 3.0  # hard negatives
        else:
            y, w = 0, 1.0
        windows.append((ci, i))
        labels.append(y)
        weights.append(w)
        clip_ids.append(ci)
labels = np.array(labels, dtype=np.float32)
weights = np.array(weights, dtype=np.float32)
clip_ids = np.array(clip_ids)
print(f"windows {len(labels)}  positives {int(labels.sum())}  negatives {int((1 - labels).sum())}")

clips = index["clips"]
padded = {}
def clip_emb(ci):
    if ci not in padded:
        c = clips[ci]
        e = raw[c["offset"] : c["offset"] + c["n"]]
        padded[ci] = np.concatenate([np.tile(silence, (HEAD - 1, 1)), e])
    return padded[ci]
def gather(sel):
    return np.stack([clip_emb(windows[j][0])[windows[j][1] : windows[j][1] + HEAD].reshape(-1) for j in sel])

# validation: 10 % of clips (grouped), chosen by seed
ids = np.unique(clip_ids)
val_clips = set(rng.choice(ids, size=max(1, len(ids) // 10), replace=False).tolist())
is_val = np.array([c in val_clips for c in clip_ids])
tr = np.where(~is_val)[0]
va = np.where(is_val)[0]

Xtr_sample = gather(rng.choice(tr, size=min(20000, len(tr)), replace=False))
mean = Xtr_sample.mean(axis=0)
std = Xtr_sample.std(axis=0) + 1e-3

w1 = rng.normal(0, np.sqrt(2 / (HEAD * DIM)), size=(HIDDEN, HEAD * DIM)).astype(np.float32)
b1 = np.zeros(HIDDEN, dtype=np.float32)
w2 = rng.normal(0, np.sqrt(1 / HIDDEN), size=HIDDEN).astype(np.float32)
b2 = np.float32(-2.0)
params = [w1, b1, w2]
m = [np.zeros_like(p) for p in params] + [0.0]
v = [np.zeros_like(p) for p in params] + [0.0]
lr, beta1, beta2, wd = 2e-3, 0.9, 0.999, 1e-4
step = 0

def forward(X):
    h = np.maximum(X @ w1.T + b1, 0)
    z = h @ w2 + b2
    return h, 1 / (1 + np.exp(-z))

def adam(i, g):
    global step
    m[i] = beta1 * m[i] + (1 - beta1) * g
    v[i] = beta2 * v[i] + (1 - beta2) * g * g
    mh = m[i] / (1 - beta1**step)
    vh = v[i] / (1 - beta2**step)
    return lr * mh / (np.sqrt(vh) + 1e-8)

def val_report():
    sel = va
    p = np.concatenate([forward((gather(sel[i : i + 4096]) - mean) / std)[1] for i in range(0, len(sel), 4096)])
    y = labels[sel]
    for thr in (0.5, 0.8, 0.9):
        tp = ((p >= thr) & (y == 1)).sum()
        fp = ((p >= thr) & (y == 0)).sum()
        print(f"   val thr {thr}: recall {tp / max(1, (y == 1).sum()):.3f}  fp windows {fp} / {(y == 0).sum()}")

def mine_hard_negatives():
    """Hard-example mining: up-weight training negatives the current head scores above 0.2."""
    global weights
    count = 0
    for i in range(0, len(tr), 4096):
        sel = tr[i : i + 4096]
        p = forward((gather(sel) - mean) / std)[1]
        hard = (labels[sel] == 0) & (p > 0.2)
        weights[sel[hard]] *= 2.0
        count += int(hard.sum())
    print(f"   mined {count} hard negative windows")

for epoch in range(35):
    if epoch in (12, 20, 28):
        mine_hard_negatives()
    perm = rng.permutation(tr)
    total = 0.0
    for s in range(0, len(perm), 512):
        sel = perm[s : s + 512]
        X = (gather(sel) - mean) / std
        X = X + rng.normal(0, 0.05, X.shape).astype(np.float32)  # light feature noise
        y = labels[sel]
        w = weights[sel] * np.where(y == 1, 4.0, 1.0)
        h, p = forward(X)
        total += float((-(y * np.log(p + 1e-7) + (1 - y) * np.log(1 - p + 1e-7)) * w).sum())
        dz = (p - y) * w / len(sel)
        gw2 = h.T @ dz + wd * w2
        gb2 = dz.sum()
        dh = np.outer(dz, w2) * (h > 0)
        gw1 = dh.T @ X + wd * w1
        gb1 = dh.sum(axis=0)
        step += 1
        w1 -= adam(0, gw1)
        b1 -= adam(1, gb1)
        w2 -= adam(2, gw2)
        m[3] = beta1 * m[3] + (1 - beta1) * gb2
        v[3] = beta2 * v[3] + (1 - beta2) * gb2 * gb2
        b2 -= lr * (m[3] / (1 - beta1**step)) / (np.sqrt(v[3] / (1 - beta2**step)) + 1e-8)
    if epoch % 5 == 4 or epoch == 0:
        print(f"epoch {epoch + 1}: loss {total / len(perm):.4f}")
        val_report()

dst.write_text(json.dumps({
    "w1": w1.tolist(), "b1": b1.tolist(), "w2": w2.tolist(), "b2": float(b2),
    "mean": mean.tolist(), "std": std.tolist(),
    "meta": {"hidden": HIDDEN, "windows": int(len(labels)), "positives": int(labels.sum()), "seed": SEED},
}))
print("wrote", dst, dst.stat().st_size // 1024, "KiB")
