"""Regenerates reference.json from the Pipecat Smart Turn implementation, used as a black box.

Run with the Python that has pipecat installed:  python generate_reference.py
"""
import base64
import json

import numpy as np
from pipecat.audio.turn.smart_turn._whisper_features import compute_whisper_log_mel_features
from pipecat.audio.turn.smart_turn.local_smart_turn_v3 import LocalSmartTurnAnalyzerV3

RATE = 16000
WINDOW = 8 * RATE
TAIL_FRAMES = 60


def b64(int16: np.ndarray) -> str:
    return base64.b64encode(int16.astype('<i2').tobytes()).decode('ascii')


def quantise(x: np.ndarray) -> np.ndarray:
    return np.clip(np.round(x * 32767), -32768, 32767).astype(np.int16)


def voiced(seconds: float, f0_start: float, f0_end: float, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    f0 = np.linspace(f0_start, f0_end, n)
    phase = 2 * np.pi * np.cumsum(f0) / RATE
    wave = sum(np.sin(h * phase) / h for h in range(1, 12))
    syllables = 0.5 + 0.5 * np.sin(2 * np.pi * 3.2 * t) ** 2
    return 0.25 * wave * syllables + 0.01 * rng.standard_normal(n)


t05 = np.arange(RATE // 2) / RATE
signals = {
    'silence': np.zeros(RATE // 2),
    'sine_1khz': 0.5 * np.sin(2 * np.pi * 1000 * t05),
    'chirp': 0.5 * np.sin(2 * np.pi * (100 * t05 + (3900 / (2 * 0.5)) * t05 ** 2)),
    'noise': 0.2 * np.random.default_rng(42).standard_normal(RATE // 2),
}
clips = {
    'voiced_falling': voiced(1.5, 180, 110, 1),
    'voiced_rising': voiced(2.0, 120, 220, 2),
    'voiced_long_8_5s': voiced(8.5, 150, 150, 3),
}

analyzer = LocalSmartTurnAnalyzerV3(sample_rate=RATE)


def window_of(pcm: np.ndarray) -> np.ndarray:
    f = pcm.astype(np.float32) / 32768.0
    f = f[-WINDOW:]
    return np.concatenate([np.zeros(WINDOW - len(f), np.float32), f])


out = {'rate': RATE, 'tailFrames': TAIL_FRAMES, 'features': [], 'probabilities': []}
for name, sig in signals.items():
    pcm = quantise(sig)
    feats = compute_whisper_log_mel_features(window_of(pcm))
    out['features'].append({
        'name': name,
        'pcm': b64(pcm),
        'shape': list(feats.shape),
        'first': feats[:, 0].round(5).tolist(),
        'tail': feats[:, -TAIL_FRAMES:].round(5).tolist(),
        'sum': float(feats.sum(dtype=np.float64)),
    })
for name, sig in clips.items():
    pcm = quantise(sig)
    p = analyzer._predict_endpoint(pcm.astype(np.float32) / 32768.0)['probability']
    out['probabilities'].append({'name': name, 'pcm': b64(pcm), 'probability': float(p)})

with open('reference.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'))
for p in out['probabilities']:
    print(p['name'], p['probability'])
