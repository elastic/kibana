/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// jsdom has no layout engine. React Flow needs a sized container, `ResizeObserver` and
// `DOMMatrixReadOnly` to measure nodes and render edges.
// Based on https://reactflow.dev/learn/advanced-use/testing#using-jest

class MockResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element) {
    // Report asynchronously: React Flow registers its container only after its children mounted
    // and ignores size updates received before that.
    setTimeout(() => {
      const contentRect = target.getBoundingClientRect();
      // EUI callouts read `borderBoxSize` from the entry; a timer that fires after a test ended
      // would otherwise throw inside whichever test runs next.
      const size = [{ inlineSize: contentRect.width, blockSize: contentRect.height }];
      this.callback(
        [
          {
            target,
            contentRect,
            borderBoxSize: size,
            contentBoxSize: size,
            devicePixelContentBoxSize: size,
          },
        ],
        this
      );
    }, 0);
  }

  unobserve() {}

  disconnect() {}
}

// React Flow only reads `m22` (the zoom) from the computed transform.
const MockDOMMatrixReadOnly = function (this: { m22: number }, transform?: string) {
  const scale = transform?.match(/scale\(([1-9.])\)/)?.[1];
  this.m22 = scale !== undefined ? Number(scale) : 1;
};

Object.defineProperties(globalThis, {
  ResizeObserver: { value: MockResizeObserver, configurable: true, writable: true },
  DOMMatrixReadOnly: { value: MockDOMMatrixReadOnly, configurable: true, writable: true },
});

Object.defineProperties(globalThis.HTMLElement.prototype, {
  offsetHeight: {
    configurable: true,
    get(this: HTMLElement) {
      return parseFloat(this.style.height) || 1;
    },
  },
  offsetWidth: {
    configurable: true,
    get(this: HTMLElement) {
      return parseFloat(this.style.width) || 1;
    },
  },
});

Object.defineProperty(globalThis.SVGElement.prototype, 'getBBox', {
  configurable: true,
  value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
});

// React Flow asks a focused node whether it matches `:focus-visible`, which jsdom does not know.
const nativeMatches = globalThis.Element.prototype.matches;
Object.defineProperty(globalThis.Element.prototype, 'matches', {
  configurable: true,
  writable: true,
  value(this: Element, selector: string) {
    return selector === ':focus-visible' ? false : nativeMatches.call(this, selector);
  },
});
