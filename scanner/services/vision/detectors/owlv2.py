"""OWLv2-B, zero-shot garment detection. Spec §4.2, backend A2."""

from __future__ import annotations

import numpy as np

from services.vision.garment import PROMPTS, Detection, choose_primary, to_detections
from services.vision.runtime import to_device

MODEL_ID = "google/owlv2-base-patch16-ensemble"

FABRIC_PROMPTS = (
    "a close-up photo of textile fabric",
    "a swatch of cloth",
    "a photo of woven or knitted fabric",
    "a photo of a piece of clothing",
)
OTHER_PROMPTS = (
    "a photo of food or a drink",
    "a photo of a glass, cup, or plate",
    "a photo of a bare indoor wall or floor",
    "a photo of a building or room",
    "a photo of a computer screen or electronic device",
    "a photo of a plant or flower",
    "a photo of an animal",
    "a photo of a vehicle",
    "a photo of paper or a book",
    "a photo of the sky or landscape",
    "a photo of a human face",
    "a close-up photo of wood, stone, plastic, or metal",
)


class Owlv2Detector:
    name = "owlv2"
    # OWLv2 scores run lower than Grounding DINO's; 0.15 until the bake-off tunes it.
    default_min_score = 0.15

    def __init__(self, device, model_id: str = MODEL_ID, threshold: float = 0.10):
        import torch
        from transformers import Owlv2ForObjectDetection, Owlv2Processor

        self._inference_mode = torch.inference_mode
        self._normalize = torch.nn.functional.normalize
        self.device = device
        self.processor = Owlv2Processor.from_pretrained(model_id)
        self.model = Owlv2ForObjectDetection.from_pretrained(model_id).eval().to(device)
        self.queries = [f"a photo of a {p}" for p in PROMPTS]
        prompts = self.processor.tokenizer(
            [*FABRIC_PROMPTS, *OTHER_PROMPTS], padding="max_length", return_tensors="pt"
        )
        with self._inference_mode():
            features = self.model.owlv2.get_text_features(**to_device(prompts, self.device))
            self._fabric_prompt_embeds = self._normalize(features.pooler_output)
        self.threshold = threshold

    def detect(self, image: np.ndarray) -> list[Detection]:
        return self._detect(image)[0]

    def detect_surface(
        self, image: np.ndarray, min_score: float
    ) -> tuple[Detection | None, float | None]:
        """Return the primary garment or a fabric margin from the same image encoding."""
        detections, outputs = self._detect(image)
        h, w = image.shape[:2]
        primary = choose_primary(detections, w, h, min_score)
        if primary is not None:
            return primary, None
        return None, self._fabric_margin(outputs, h, w)

    def _fabric_margin(self, outputs, height: int, width: int) -> float:
        with self._inference_mode():
            rows, cols = outputs.image_embeds.shape[1:3]
            # Ignore patches whose centres fall in OWLv2's right/bottom padding.
            side = max(height, width)
            rows_used = max(1, int(rows * height / side + 0.5))
            cols_used = max(1, int(cols * width / side + 0.5))
            patches = outputs.class_embeds.reshape(rows, cols, -1)[:rows_used, :cols_used]
            scores = self._normalize(patches, dim=-1) @ self._fabric_prompt_embeds.T
            split = len(FABRIC_PROMPTS)
            return (scores[..., :split].max() - scores[..., split:].max()).item()

    def _detect(self, image: np.ndarray):
        from PIL import Image

        h, w = image.shape[:2]
        inputs = self.processor(
            text=[self.queries], images=Image.fromarray(image), return_tensors="pt"
        )
        with self._inference_mode():
            outputs = self.model(**to_device(inputs, self.device))
        side = max(h, w)  # OWLv2 pads to a square at the bottom/right; boxes live in that frame
        res = self.processor.post_process_grounded_object_detection(
            outputs,
            threshold=self.threshold,
            target_sizes=[(side, side)],
            text_labels=[self.queries],
        )[0]
        detections = to_detections(
            res["text_labels"], res["scores"].tolist(), res["boxes"].tolist(), w, h
        )
        return detections, outputs
