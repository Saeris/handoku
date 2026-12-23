/**
 * The decoders, off the main thread.
 *
 * Two symbologies with nothing in common but their input: QR, and the EAN/UPC
 * family for product packaging. The library ships each as a plain function —
 * pixels in, symbol out — so combining them is the application's call rather
 * than something it has to be configured into.
 *
 * `serveDecoder` takes any decoder, so this hands it one made of both and leaves the message protocol to the library.
 */
import { createQrDecoder } from "@saeris/handoku";
import { createLinearDecoder } from "@saeris/handoku/linear";
import { serveDecoder } from "@saeris/handoku/worker";

// A second for QR. A worker has no preview to block, so it can afford more than the 120ms default, and nearly everything that reads at all reads within this. With no limit, a frame that looks like a symbol and cannot be read could hold the worker for ten seconds while the camera moves on.
const qr = createQrDecoder({ timeBudgetMs: 1000 });
// UPC-E is asked for explicitly, because the library does not enable it by
// default — six digits is thin evidence and it costs false positives on a
// corpus that holds none. This is a scanner pointed at real packaging, where
// bottle necks and small cans genuinely carry the compressed form, so the
// trade lands the other way here.
// Half a second for barcodes: a desktop reads nearly everything in 120ms, and
// this leaves room for a phone several times slower without letting a frame
// of noise hold the worker for longer than that.
const linear = createLinearDecoder({
  timeBudgetMs: 500,
  formats: [`ean_13`, `ean_8`, `upc_a`, `upc_e`]
});

/**
 * QR first, then linear.
 *
 * Not arbitrary. A QR symbol carries Reed-Solomon correction, so a wrong read
 * is essentially impossible — it either reconstructs or it does not. A linear
 * barcode has only a check digit, one in ten of which passes by chance, so it
 * is the one that can in principle answer confidently and wrongly. Asking the
 * safer decoder first means a frame holding a QR never reaches the riskier one.
 */
serveDecoder(self, {
  decode: (image) => qr.decode(image) ?? linear.decode(image)
});
