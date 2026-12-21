# Photographing factory fabric for the fault model

These photos teach the fault model what good cloth looks like in our factories and show it real
faults to be tested on. The retrain notebook (`notebooks/retrain_kaggle.ipynb`) reads them from a
private Kaggle dataset called `texpilot-factory`. Most of the value is in the **good** photos: the
model learns only from good cloth, and the fault photos are used to measure it.

## What to shoot

- **At least 10 different fabrics**: mix wovens (plain, twill, denim), knits (jersey, rib, fleece)
  and prints. Different colours of the same cloth count as different fabrics.
- **Per fabric, at least 30 good photos, and 60 if you can**: flat cloth with no fault anywhere in
  the frame. Move a little between shots so no two photos show the same patch. The good photos set
  how often the scanner may flag clean cloth: about 30 of them can back a false-alarm rate of 10%,
  about 60 a rate of 5% (both at 95% confidence), and fewer photos only a higher one.
- **Every fault you can find**, ideally **10 or more per fault type** for each fabric. One fault
  per photo is best; it does not have to be in the centre.
- A few shots of each fabric in **ordinary factory light**, on purpose. The scanner is used there,
  so the model must be tested there too.

## Phone settings

- Main (1x) camera. No zoom, no wide-angle lens, no portrait mode, no filters or beauty mode.
- Flash off. HDR on automatic is fine.
- Highest photo quality, JPEG or HEIC (convert HEIC to JPEG before uploading).
- Tap on the cloth to focus before each shot. Check the photo is sharp; delete blurred ones.

## Light, distance and angle

- **Light**: soft daylight from a window or an LED panel, no direct sun. Avoid glare and shiny
  spots: if you see a white patch on the cloth, move or tilt the light, not the phone.
- No shadow of the phone or your hand on the cloth.
- **Distance**: about 20 to 30 cm. The fabric must **fill the whole frame**: no table, floor,
  hands or labels at the edges.
- Add a few **close-ups** (about 10 cm) of each fault, and of good cloth too.
- **Angle**: phone parallel to the cloth, looking straight down. Lay the cloth flat and smooth it;
  only fold or crease it when the fault itself is a fold or crease.

## Fault names (folder names)

Use exactly these folder names. If you are not sure, use `other` and write what it is in the
notes file.

| Folder | Faults that go in it |
|---|---|
| `good` | no fault anywhere in the photo |
| `hole` | holes, cuts, tears, needle marks, burns |
| `stain` | oil, dirt, colour spots, any stain |
| `broken_yarn` | broken end or pick, cut thread, missing yarn, cut selvage |
| `slub_knot` | thick place, slub, knot, nep |
| `misweave` | float, wrong pattern, double pick, mispick, bar, warp or weft defect |
| `fold_crease` | crease, wrinkle, fold mark, line |
| `contamination` | foreign fibre, fly, fuzz ball, bits of metal or plastic |
| `other` | a fault that fits none of the above |

## Folders and file names

```
factory/
  denim_blue_3x1/
    good/          denim_blue_3x1_good_001.jpg, ..._002.jpg, ...
    hole/          denim_blue_3x1_hole_001.jpg, ...
    stain/         ...
  jersey_white/
    good/
    broken_yarn/
  notes.txt        optional: fabric details, anything unusual
```

- One folder per fabric. Name it in lowercase with underscores: what it is, colour, and the
  weave or GSM if you know it (`jersey_white_180gsm`). Keep the same name every time you add more.
- Inside it, one folder per fault name above, plus `good`.
- File names: `<fabric>_<fault>_<number>.jpg`, numbered from 001. Never reuse a number.

## Masks (optional, very useful)

A mask shows exactly where the fault is, so the model's heat map can be checked.

- Same size as the photo, black background, the fault painted pure white.
- Save it as PNG next to the photo with `_mask` added: `denim_blue_3x1_hole_001_mask.png` beside
  `denim_blue_3x1_hole_001.jpg`.
- Free tools: GIMP (new layer filled black, paint the fault white with the brush, hide the photo
  layer, Export As PNG) or Photopea in the browser (same steps). Cover the whole fault with a
  small margin; it does not have to be pixel perfect.
- No masks for `good` photos.

## Privacy

- No faces, people, hands or name badges in any photo.
- No brand labels, order numbers, customer names or company logos unless the company has agreed in
  writing. Crop or reshoot instead.
- Do not upload photos of cloth a customer has asked to keep confidential.

## Upload

1. Zip the whole `factory` folder (the zip should open to `factory/<fabric>/...`).
2. On kaggle.com: **Datasets > New Dataset**, upload the zip, name it **texpilot-factory**, keep it
   **Private**, and add Anas (`anastabba`) as a collaborator if you created it from your account.
3. To add photos later, open the dataset and choose **New Version** with the updated zip (same
   folder names, new file numbers).
4. Tell Anas, so `anastabba/texpilot-factory` is added to the kernel's data (in the notebook:
   **Add data**; for the GitHub-run kernel: the `datasets` list in `.github/kaggle-run.json`).

The team's fabrics are kept out of training by default and used to test how the model does on
cloth it has never seen; their good photos are also enrolled as few-shot memories in the exported
model folder.

## Checklist

- [ ] At least 10 fabrics, different weaves, knits and prints
- [ ] At least 30 good photos per fabric (60 if you can), cloth filling the frame, 20 to 30 cm,
      looking straight down
- [ ] Every fault found, ideally 10 or more per fault type, in the right folder name
- [ ] A few shots in normal factory light, plus some close-ups
- [ ] No glare, no shadow, no blur (blurred photos deleted)
- [ ] Folder and file names as above, lowercase with underscores
- [ ] Masks (optional) saved as `<photo name>_mask.png` beside the photo
- [ ] No faces, labels, logos or customer names
- [ ] `factory` folder zipped and uploaded as the private Kaggle dataset `texpilot-factory`
