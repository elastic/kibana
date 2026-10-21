/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Canvases larger than this many pixels are not mirrored; reading them back costs too much. */
export const MAX_MIRRORED_CANVAS_PIXELS = 4096 * 4096;

export const CANVAS_MIRROR_DELAY_MS = 80;

/**
 * A document that may not run scripts renders a `<canvas>` as its fallback content, which is
 * empty, so a canvas that was drawn on shows nothing even though its bitmap is correct. The
 * mirror copies each drawn canvas's bitmap into the element's CSS background, which such a
 * document does paint. A canvas that holds nothing keeps whatever background it had, so the
 * placeholder pattern still tells the viewer it was not replayed.
 */
export const mirrorCanvases = (doc: Document): void => {
  const blanks = new Map<string, string>();
  const blankUrl = (width: number, height: number): string | undefined => {
    const key = `${width}x${height}`;
    const known = blanks.get(key);
    if (known !== undefined) {
      return known;
    }
    try {
      const blank = doc.createElement('canvas');
      blank.width = width;
      blank.height = height;
      const url = blank.toDataURL();
      blanks.set(key, url);
      return url;
    } catch {
      return undefined;
    }
  };

  doc.querySelectorAll('canvas').forEach((canvas) => {
    const { width, height } = canvas;
    if (!width || !height || width * height > MAX_MIRRORED_CANVAS_PIXELS) {
      return;
    }
    let url: string;
    try {
      url = canvas.toDataURL();
    } catch {
      // A canvas holding cross-origin content cannot be read back.
      return;
    }
    if (url === blankUrl(width, height)) {
      return;
    }
    canvas.style.backgroundImage = `url(${url})`;
    canvas.style.backgroundSize = '100% 100%';
    canvas.style.backgroundRepeat = 'no-repeat';
    // Without scripts the canvas is a block that fills its container; keep its recorded size.
    canvas.style.maxWidth = `${width}px`;
  });
};

/** Runs `mirrorCanvases` once things have settled after the last request. */
export const createCanvasMirror = (getDocument: () => Document | null | undefined) => {
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    schedule: (delayMs: number = CANVAS_MIRROR_DELAY_MS): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        const doc = getDocument();
        if (doc) {
          mirrorCanvases(doc);
        }
      }, delayMs);
    },
    cancel: (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
};
