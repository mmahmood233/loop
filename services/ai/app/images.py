from __future__ import annotations

import io
import warnings
from pathlib import Path

from fastapi import UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .errors import ServiceError

ALLOWED = {"JPEG", "PNG", "WEBP"}


async def process_uploads(files: list[UploadFile], max_count: int = 4, max_bytes: int = 8 * 1024 * 1024) -> list[Path]:
    if not 1 <= len(files) <= max_count:
        raise ServiceError("invalid_input", 422, "Upload between 1 and 4 photos.")
    paths = []
    try:
        for upload in files:
            data = bytearray()
            while chunk := await upload.read(min(65536, max_bytes + 1 - len(data))):
                data.extend(chunk)
                if len(data) > max_bytes:
                    raise ServiceError("too_large", 413, "Each photo must be 8 MB or smaller.")
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("error", Image.DecompressionBombWarning)
                    image = Image.open(io.BytesIO(data))
                    if image.format not in ALLOWED:
                        raise ValueError("format")
                    image.verify()
                    image = Image.open(io.BytesIO(data))
                    image = ImageOps.exif_transpose(image).convert("RGBA")
                    image = Image.alpha_composite(Image.new("RGBA", image.size, "white"), image).convert("RGB")
                    image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
                    output = io.BytesIO()
                    image.save(output, format="JPEG", quality=88, optimize=True)
            except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
                raise ServiceError("invalid_input", 422, "Photo must be a valid JPEG, PNG, or WebP image.") from None
            import tempfile
            with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as handle:
                handle.write(output.getvalue())
                paths.append(Path(handle.name))
        return paths
    except Exception:
        for path in paths:
            path.unlink(missing_ok=True)
        raise

