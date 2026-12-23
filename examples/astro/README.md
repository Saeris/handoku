# handoku Astro demo

A field test for the reader against a real camera. See what it reads, in real light, on the device you would actually scan with.

| Route            | What it does                                                                            |
| ---------------- | --------------------------------------------------------------------------------------- |
| `/`              | what this is, and links to the two scanners                                             |
| `/scanner`       | reads one code and shows its type, its payload, and a link if it is one                 |
| `/scanner-debug` | the same, stage by stage on screen, and keeps scanning so a shelf can be worked through |

Both scanners read QR and the EAN/UPC family. Both release the camera when the page is left, and `/scanner` also releases it while hidden and reopens it on return. [`src/workers/decoder.ts`](src/workers/decoder.ts) hands `serveDecoder` a decoder made of a QR one and a linear one, and asks the QR one first: QR carries error correction, a linear barcode has only a check digit.

## Just on this machine

From the repository root:

```sh
yarn install
yarn demo
```

Open <http://localhost:4321>. `localhost` counts as a secure context, so a laptop's camera works without HTTPS.

The dev server resolves `@saeris/handoku` to the library's source, so an edit under `src/` shows up without rebuilding. A production build (`yarn workspace @saeris/handoku-example-astro run build`) resolves to `dist/` like any consumer, so run `vp pack` first.

`astro dev` may detach and run in the background. From `examples/astro`, `yarn astro dev stop` ends it.

## With a real phone

A camera requires a secure context, and `http://192.168.x.x` is not one. The share script puts the dev server behind an HTTPS tunnel with a publicly trusted certificate, so nothing needs installing on the phone.

It uses [Portless][portless], which `yarn install` covers, and needs the ngrok binary and a free account:

```sh
# once, if you do not already have it
choco install ngrok        # or: brew install ngrok
ngrok config add-authtoken <token>
```

Then, from the repository root:

```sh
yarn demo:share
```

It prints a QR of the tunnel URL: scan it with the phone's camera app and the demo opens. The script needs a Node version that runs TypeScript directly (22.18 or later).

The tunnel is public while it runs, and it serves a dev server, which includes the source it serves. Stop it when you are done. Free ngrok shows a warning page on the first visit; tap through it once.

**If it says authentication is not configured**, check for orphaned agents before touching your token. Free ngrok allows three simultaneous sessions, and a Ctrl+C that does not fully clean up leaves one holding a slot, which Portless reports as an authentication error. End the leftover `ngrok` process and try again.

[portless]: https://github.com/vercel-labs/portless
