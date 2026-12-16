"""Decode uploaded images the same way everywhere: upright, RGB, bounded size."""

from __future__ import annotations

import io

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from services.vision.errors import UnsupportedImage

#: Detectors resize to ~800-1000 px and the heads to 224; nothing needs 12 MP.
MAX_SIDE = 1600


def to_8bit(im: Image.Image) -> Image.Image:
    """16-bit greyscale (flatbed TIFFs, 16-bit PNGs) to 8-bit "L", scaled. Pillow's own convert
    clips at 255, so a normal 16-bit photo came out almost white. Other modes pass through."""
    if not im.mode.startswith("I;16"):
        return im
    a = np.asarray(im).astype(np.uint32)
    return Image.fromarray(((a + 128) // 257).astype(np.uint8), "L")


def decode_image(
    data: bytes, max_side: int = MAX_SIDE, *, min_side: int | None = None
) -> np.ndarray:
    """HxWx3 uint8 RGB, rotated upright per EXIF, longest side at most ``max_side``."""
    try:
        with Image.open(io.BytesIO(data)) as im:
            # JPEG only: decode at 1/2, 1/4 or 1/8 scale while still >= max_side on both sides, so
            # a 100 MP photo is not held at full size (twice: the API decodes before the scanner).
            # 12 MP phone photos (4032 x 3024) decode at full size, as before.
            target = max(max_side, min_side or 0)
            im.draft(None, (target, target))
            if im.width * im.height > (Image.MAX_IMAGE_PIXELS or float("inf")):
                # Pillow only warns between 1x and 2x its limit; a 108 MP PNG took 1.2 GB here.
                raise UnsupportedImage(
                    f"image too large to decode safely: {im.width}x{im.height} pixels"
                )
            im = ImageOps.exif_transpose(im)  # phones store rotation as a tag, not pixels
            if min_side is not None and min(im.size) < min_side:
                raise UnsupportedImage(
                    "The photo is too small to read. Take it again closer and sharper."
                )
            im = to_8bit(im)
            if im.mode in ("RGBA", "LA") or "transparency" in im.info:
                rgba = im.convert("RGBA")
                background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                im = Image.alpha_composite(background, rgba).convert("RGB")
            else:
                im = im.convert("RGB")
            if max(im.size) > max_side:
                im.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
            return np.asarray(im).copy()
    except Image.DecompressionBombError as e:
        # Not an OSError: uncaught it became a 500, which the app's queue retries forever.
        raise UnsupportedImage(f"image too large to decode safely: {e}") from e
    except UnsupportedImage:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as e:
        raise UnsupportedImage(f"cannot decode image: {e}") from e
