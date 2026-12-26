"""Turns item photos into numbers: an embedding for "looks alike", and a fingerprint for "is the same photo"."""
from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

MODEL = Path(__file__).resolve().parent.parent / "models" / "image" / "vision.onnx"
MODEL_NAME = "marqo-fashionSigLIP-int8"
DARK, BLURRY = 90, 0.1


def open_photo(data: bytes) -> Image.Image:
    return ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")


def fingerprint(image: Image.Image) -> str:
    """256 bits, one per comparison of neighbouring brightness. Survives resizing and re-saving."""
    small = np.asarray(image.convert("L").resize((17, 16), Image.Resampling.LANCZOS), np.int16)
    return np.packbits(small[:, 1:] > small[:, :-1]).tobytes().hex()


def photo_problems(image: Image.Image, count: int) -> list[str]:
    """What a seller could improve: 'dark' and 'blurry' describe the first photo."""
    grey = image.convert("L")
    grey.thumbnail((512, 512), Image.Resampling.LANCZOS)
    light = np.asarray(grey, np.float32)
    edges = 4 * light[1:-1, 1:-1] - light[:-2, 1:-1] - light[2:, 1:-1] - light[1:-1, :-2] - light[1:-1, 2:]
    problems = []
    # Even a black coat on a plain background has bright parts, so look at the brightest tenth.
    if np.percentile(light, 90) < DARK:
        problems.append("dark")
    # The sharpest edges, compared with the contrast there is. Percentiles, because plain backgrounds have no edges.
    contrast = np.percentile(light, 95) - np.percentile(light, 5)
    if contrast > 10 and np.percentile(np.abs(edges), 99) / contrast < BLURRY:
        problems.append("blurry")
    if count == 1:
        problems.append("few_photos")
    return problems


class PhotoModel:
    def __init__(self, path: Path = MODEL):
        import onnxruntime

        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 4
        self.session = onnxruntime.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])

    def embed(self, image: Image.Image) -> list[float]:
        pixels = np.asarray(image.resize((224, 224), Image.Resampling.BICUBIC), np.float32) / 127.5 - 1
        vector = self.session.run(["image_embeds"], {"pixel_values": pixels.transpose(2, 0, 1)[None]})[0][0]
        return (vector / np.linalg.norm(vector)).astype(float).round(6).tolist()
