/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CANVAS_MIRROR_DELAY_MS, createCanvasMirror, mirrorCanvases } from './canvas_mirror';
import type { MirroredCanvases } from './canvas_mirror';

const BLANK = 'data:image/png;base64,BLANK';
const DRAWN = 'data:image/png;base64,DRAWN';

const addCanvas = (
  doc: Document,
  {
    drawn,
    width = 360,
    height = 180,
  }: {
    drawn: boolean;
    width?: number;
    height?: number;
  }
) => {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.toDataURL = () => (drawn ? DRAWN : BLANK);
  doc.body.appendChild(canvas);
  return canvas;
};

describe('canvas mirror', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    // jsdom has no canvas; an empty canvas produces the blank image, whatever its size.
    jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => BLANK);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe('mirrorCanvases', () => {
    it('copies a drawn canvas into its background at its recorded size', () => {
      const canvas = addCanvas(document, { drawn: true });

      mirrorCanvases(document);

      expect(canvas.style.backgroundImage).toBe(`url(${DRAWN})`);
      expect(canvas.style.backgroundSize).toBe('100% 100%');
      expect(canvas.style.maxWidth).toBe('360px');
    });

    it('leaves a canvas that holds nothing alone, so its placeholder still shows', () => {
      const canvas = addCanvas(document, { drawn: false });

      mirrorCanvases(document);

      expect(canvas.style.backgroundImage).toBe('');
    });

    it('mirrors every drawn canvas and only those', () => {
      const first = addCanvas(document, { drawn: true });
      const second = addCanvas(document, { drawn: false });
      const third = addCanvas(document, { drawn: true, width: 100, height: 50 });

      mirrorCanvases(document);

      expect(first.style.backgroundImage).not.toBe('');
      expect(second.style.backgroundImage).toBe('');
      expect(third.style.maxWidth).toBe('100px');
    });

    it('skips a canvas that has no size', () => {
      const canvas = addCanvas(document, { drawn: true, width: 0, height: 0 });

      mirrorCanvases(document);

      expect(canvas.style.backgroundImage).toBe('');
    });

    it('skips a canvas too large to read back cheaply', () => {
      const canvas = addCanvas(document, { drawn: true, width: 8000, height: 8000 });

      mirrorCanvases(document);

      expect(canvas.style.backgroundImage).toBe('');
    });

    it('skips a canvas that cannot be read back', () => {
      const canvas = addCanvas(document, { drawn: true });
      canvas.toDataURL = () => {
        throw new Error('tainted');
      };

      expect(() => mirrorCanvases(document)).not.toThrow();
      expect(canvas.style.backgroundImage).toBe('');
    });

    it('gives a canvas its own styles back when it is cleared after being mirrored', () => {
      const mirrored: MirroredCanvases = new WeakMap();
      let drawn = true;
      const canvas = addCanvas(document, { drawn: true });
      canvas.toDataURL = () => (drawn ? DRAWN : BLANK);
      canvas.style.backgroundImage = 'url(placeholder.png)';
      canvas.style.maxWidth = '50%';

      mirrorCanvases(document, mirrored);
      expect(canvas.style.backgroundImage).toBe(`url(${DRAWN})`);

      drawn = false;
      mirrorCanvases(document, mirrored);

      expect(canvas.style.backgroundImage).toBe('url(placeholder.png)');
      expect(canvas.style.maxWidth).toBe('50%');
      expect(canvas.style.backgroundSize).toBe('');
    });

    it('does not touch the styles of a blank canvas it never mirrored', () => {
      const canvas = addCanvas(document, { drawn: false });
      canvas.style.backgroundImage = 'url(placeholder.png)';

      mirrorCanvases(document, new WeakMap());

      expect(canvas.style.backgroundImage).toBe('url(placeholder.png)');
    });

    it('does nothing for a document without canvases', () => {
      expect(() => mirrorCanvases(document)).not.toThrow();
    });
  });

  describe('createCanvasMirror', () => {
    it('mirrors once after a burst of requests', () => {
      jest.useFakeTimers();
      const canvas = addCanvas(document, { drawn: true });
      const spy = jest.spyOn(canvas, 'toDataURL');
      const mirror = createCanvasMirror(() => document);

      mirror.schedule();
      mirror.schedule();
      mirror.schedule();
      jest.advanceTimersByTime(CANVAS_MIRROR_DELAY_MS - 1);
      expect(spy).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);

      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('keeps mirroring while requests keep coming, and picks up the last drawing', () => {
      jest.useFakeTimers();
      const canvas = addCanvas(document, { drawn: true });
      const spy = jest.spyOn(canvas, 'toDataURL');
      const mirror = createCanvasMirror(() => document);

      for (let elapsed = 0; elapsed < 4 * CANVAS_MIRROR_DELAY_MS; elapsed += 10) {
        mirror.schedule();
        jest.advanceTimersByTime(10);
      }

      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(canvas.style.backgroundImage).toBe(`url(${DRAWN})`);
    });

    it('clears a mirrored canvas whose drawing was cleared', () => {
      jest.useFakeTimers();
      let drawn = true;
      const canvas = addCanvas(document, { drawn: true });
      canvas.toDataURL = () => (drawn ? DRAWN : BLANK);
      const mirror = createCanvasMirror(() => document);

      mirror.schedule();
      jest.advanceTimersByTime(CANVAS_MIRROR_DELAY_MS);
      expect(canvas.style.backgroundImage).toBe(`url(${DRAWN})`);

      drawn = false;
      mirror.schedule();
      jest.advanceTimersByTime(CANVAS_MIRROR_DELAY_MS);

      expect(canvas.style.backgroundImage).toBe('');
    });

    it('does nothing once cancelled', () => {
      jest.useFakeTimers();
      const canvas = addCanvas(document, { drawn: true });
      const mirror = createCanvasMirror(() => document);

      mirror.schedule();
      mirror.cancel();
      jest.advanceTimersByTime(1_000);

      expect(canvas.style.backgroundImage).toBe('');
    });

    it('does nothing when the document is gone', () => {
      jest.useFakeTimers();
      const mirror = createCanvasMirror(() => null);

      mirror.schedule();

      expect(() => jest.advanceTimersByTime(1_000)).not.toThrow();
    });
  });
});
