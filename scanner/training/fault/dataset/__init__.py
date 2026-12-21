"""Fabric-defect dataset builder: many raw sources -> one MVTec-layout dataset.

Modules: sources (registry, finders, indexers, downloads), labels (unified classes and per-source
tables), dedupe (exact + near-duplicate search), build (the CLI), card (DATASET_CARD.md).

Output layout (OUT/), one category per "<source>__<fabric>" ([a-z0-9_]):

    <category>/train/good/<id>.png            real good images (+ <id>_ph<k>.png phone copies)
    <category>/test/good/<id>.png
    <category>/test/<unified_class>/<id>.png  real defects (all real defects are test)
    <category>/test/synth_<class>/<id>.png    synthetic defects on held-out good images
    <category>/ground_truth/<dir>/<id>_mask.png  binary 0/255 masks, same size as the image
    <category>__phone/...                     phone-capture copies of the category, same layout
    manifest.csv  stats.json  duplicates.csv  DATASET_CARD.md

manifest.csv columns: id, path, source, category, label (good|defect), source_class,
unified_class, split (train|test), synthetic (0|1), phone_aug (0|1), sha1 (pixels), dhash,
orig_path, licence, width, height, mask (relative path or empty).

Readable as-is by training.fault.data.index_mvtec_layout(OUT, dataset=...).
"""
