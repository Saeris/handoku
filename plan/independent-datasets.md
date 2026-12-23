# Independent datasets

Sets the reader was not developed on, scored to find out how far the figures in `qr-coverage.md` and `linear-coverage.md` carry to other people's pictures. Nothing under `src/` was changed to make any figure here, and the readers were run once, after the rules below were written down and before anyone looked at a failure. Once somebody tunes against a set, it stops being independent: note it here when that happens.

## Sources

| set | source | pin | licence | ground truth |
| --- | --- | --- | --- | --- |
| `jsqr` | `github.com/cozmo/jsQR`, `tests/end-to-end/` | `8e6a036beafa` | Apache-2.0 | `output.json`: what jsQR itself read, so a disagreement needs checking by hand; `null` where it read nothing |
| `opencv-qr` | `github.com/opencv/opencv_extra`, `testdata/cv/qrcode/` | `74abb8ed2d0c` | no licence file, so never commit these images or copies of them | `info` in each `dataset_config.json`; images without an entry have none |
| `csqr-d` | `github.com/Akula538/CSQR-D`, `data/qr/data1`, `data3`, `data4` | `424a2a313a3f` | MIT | `data3/manifest.json` gives the text of 20 folded prints; `data1` (169) and `data4` (68) have none |
| `curved-surfaces` | `data.mendeley.com/datasets/m6mfwc52vk/1`, `flat` and `random` | archive SHA-256 `706352654a74…aae7523` | CC BY 4.0 | `bitmaps/1.json` gives the text; all 92 photographs are of that one symbol |
| `dynamsoft` | `github.com/Dynamsoft/datasets-from-dynamsoft`, `synthetic-benchmark/dataset-by-format/` | `20116d3295d4`, and a SHA-256 per image | CC BY 4.0 | `manifest.jsonl`: format and text of every symbol; synthetic renders, not photographs |

`yarn corpus:independent-qr` and `yarn corpus:dynamsoft` fetch them into `.corpus/`, which is ignored by git. Mendeley Data refuses Node's `fetch`, so that one archive is downloaded with `curl`.

Not fetched:

- QR_DEB_TRL_DATASET (CC BY 4.0, Google Drive folder `1tKBJlFb34EyO09QVZq4hT7_R2pXC0vUD`): 2,389 photographs, about 7.95 GB (mean size of a sample of 40, times the count), which is over the 5 GB set for this round. It can be listed and downloaded without signing in. A fetch would need about 8 GB of disk, a walker over the Drive folders, and its own SHA-256 manifest written on the first download, since Drive publishes no hashes.
- BarBeR: needs an account and is licensed for non-commercial use only.

## Rules

- Every build gets the same pixels: flattened onto white, converted to sRGB, capped at 1600 pixels wide.
- A reading is correct when its text equals the text of any symbol recorded for the image, in a format the decoder was asked for. A leading byte order mark and trailing line breaks are ignored. GTINs are compared as 13 digits, with UPC-E expanded; Codabar without its start and stop letters; GS1-128 without brackets or separators.
- A `jsqr` image with bytes recorded but empty text is excluded: jsQR leaves the text empty when the bytes are not UTF-8.
- An `opencv-qr` image that lists a symbol as `SKIP` is excluded, its labels being incomplete.
- An image with no recorded text is counted only as decoded or not.
- 0.1.0 reads QR and EAN/UPC only, so it has no figure for the other symbologies.
