/**
 * Turning a camera into greyscale frames.
 *
 * The scanner in `@saeris/handoku` is a pure decoder: pixels in, string
 * out. Acquiring those pixels — permissions, track constraints, the draw loop
 * — belongs to the application, and this is the smallest thing that does it.
 */

/** A running camera session. */
export interface Camera {
  /** Grab the current frame as greyscale, or `null` before the first paint. */
  grab(): { data: Uint8ClampedArray; width: number; height: number } | null;
  /** Call `listener` if the camera goes away by itself: unplugged, or taken by another app. */
  onLost(listener: () => void): void;
  /** Stop the tracks and release the device. */
  stop(): void;
  /** What the browser actually gave us, which is rarely what was asked for. */
  readonly settings: MediaTrackSettings;
}

/**
 * Open the rear camera and start painting it into an offscreen canvas.
 *
 * `facingMode: environment` is a preference rather than a guarantee — a laptop
 * with one camera ignores it — so the caller is told what it actually got.
 */
export const openCamera = async (
  video: HTMLVideoElement,
  { width = 1280, height = 720 } = {}
): Promise<Camera> => {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: `environment` },
      width: { ideal: width },
      height: { ideal: height }
    },
    audio: false
  });

  const stop = (): void => {
    for (const t of stream.getTracks()) t.stop();
    // Only if a later session has not already taken the element over.
    if (video.srcObject === stream) video.srcObject = null;
  };

  const canvas = document.createElement(`canvas`);
  // `willReadFrequently` matters here: without it the browser keeps the canvas
  // on the GPU and every `getImageData` is a synchronous readback, which is
  // the single most expensive thing in this loop.
  const context = canvas.getContext(`2d`, { willReadFrequently: true });

  // The camera is already on: anything that fails from here has to turn it off
  // again, or its light stays lit with nothing able to reach it.
  try {
    if (context === null) throw new Error(`2d canvas is unavailable`);
    video.srcObject = stream;
    video.setAttribute(`playsinline`, ``);
    await video.play();
  } catch (error) {
    stop();
    throw error;
  }

  const track = stream.getVideoTracks().at(0);

  return {
    settings: track?.getSettings() ?? {},

    grab: () => {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w === 0 || h === 0) return null;

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      context.drawImage(video, 0, 0, w, h);
      const { data } = context.getImageData(0, 0, w, h);

      // Rec. 601 luma, matching the library's own `toGray`. Done here rather
      // than by shipping RGBA to the worker because it quarters the bytes
      // transferred per frame.
      const grey = new Uint8ClampedArray(w * h);
      for (let i = 0, p = 0; i < grey.length; i++, p += 4) {
        grey[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      }

      return { data: grey, width: w, height: h };
    },

    onLost: (listener) => {
      track?.addEventListener(`ended`, listener, { once: true });
    },

    stop
  };
};

/** Say what went wrong in terms of what the person can do about it. */
export const describeCameraError = (error: unknown): string => {
  if (!isSecureContext) {
    return `The camera needs HTTPS or localhost. This page was loaded over an insecure connection.`;
  }
  const name = error instanceof Error ? error.name : ``;
  if (name === `NotAllowedError` || name === `SecurityError`) {
    return `Camera permission was denied. Allow the camera for this site in the browser's settings, then try again.`;
  }
  if (name === `NotFoundError` || name === `OverconstrainedError`) {
    return `No camera was found on this device.`;
  }
  if (name === `NotReadableError`) {
    return `The camera is in use by another app. Close it, then try again.`;
  }
  return `Camera unavailable: ${String(error)}`;
};
