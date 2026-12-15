"""The lab export must preserve every mask pixel and never silently relabel a defect."""

from io import BytesIO
from zipfile import ZipFile

import cv2
import numpy as np
import pytest

from scripts.export_cut_benchmark import mask_runs, read_sample, resume


def test_mask_edges_disconnected_runs_and_compression_noise():
    mask = np.array([[255, 255, 7, 255], [0, 127, 128, 0], [0, 1, 0, 1]], np.uint8)
    assert mask_runs(mask, mask.shape) == [[0, 0, 2], [0, 3, 4], [1, 2, 3]]


@pytest.mark.parametrize(
    "mask",
    [
        None,
        np.zeros((2, 2), np.uint8),
        np.eye(3, dtype=np.uint8),
        np.full((2, 2), 255, np.uint8),
        np.eye(2),
    ],
)
def test_invalid_masks_are_errors(mask):
    with pytest.raises(ValueError):
        mask_runs(mask, (2, 2))


def test_actual_mask_required_for_any_defect_subtype():
    good = "WFDD/grey_cloth/test/good/001.png"
    defect = "WFDD/grey_cloth/test/string/001.png"
    data = cv2.imencode(".png", np.zeros((2, 3, 3), np.uint8))[1].tobytes()
    with ZipFile(BytesIO(), "w") as archive:
        archive.writestr(good, data)
        archive.writestr(defect, data)
        _, row = read_sample(archive, good)
        assert row == dict(id=good[5:], fabric="grey_cloth", width=3, height=2, mask=[])
        with pytest.raises(KeyError, match="ground_truth/string/001_mask.png"):
            read_sample(archive, defect)


def test_resume_truncates_a_torn_last_row_and_rejects_the_wrong_order(tmp_path):
    dest = tmp_path / "predictions.jsonl"
    names = ["WFDD/a", "WFDD/b"]
    assert resume(dest, names) == 0
    dest.write_bytes(b'{"id":"a"}\n{"id":')
    assert resume(dest, names) == 1
    assert dest.read_bytes() == b'{"id":"a"}\n'
    with pytest.raises(ValueError, match="order"):
        resume(dest, names[::-1])
