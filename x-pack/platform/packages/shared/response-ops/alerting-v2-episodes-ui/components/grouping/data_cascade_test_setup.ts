/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const VIEWPORT_HEIGHT = 800;
const VIEWPORT_WIDTH = 1200;

export const setUpDataCascadeJsdomLayout = (): (() => void) => {
  const sizes: Array<[string, number]> = [
    ['offsetHeight', VIEWPORT_HEIGHT],
    ['clientHeight', VIEWPORT_HEIGHT],
    ['scrollHeight', VIEWPORT_HEIGHT],
    ['offsetWidth', VIEWPORT_WIDTH],
    ['clientWidth', VIEWPORT_WIDTH],
    ['scrollWidth', VIEWPORT_WIDTH],
  ];

  const originalDescriptors = sizes.map(
    ([prop]) => [prop, Object.getOwnPropertyDescriptor(HTMLElement.prototype, prop)] as const
  );

  for (const [prop, value] of sizes) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value });
  }

  const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
  const originalScrollTo = HTMLElement.prototype.scrollTo;
  const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  const originalResizeObserver = global.ResizeObserver;

  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
    return {
      width: VIEWPORT_WIDTH,
      height: VIEWPORT_HEIGHT,
      top: 0,
      left: 0,
      right: VIEWPORT_WIDTH,
      bottom: VIEWPORT_HEIGHT,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  } as HTMLElement['getBoundingClientRect'];

  HTMLElement.prototype.scrollTo = jest.fn() as unknown as HTMLElement['scrollTo'];
  HTMLElement.prototype.scrollIntoView = jest.fn();

  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;

  return () => {
    for (const [prop, descriptor] of originalDescriptors) {
      if (descriptor) {
        Object.defineProperty(HTMLElement.prototype, prop, descriptor);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
      }
    }
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    HTMLElement.prototype.scrollTo = originalScrollTo;
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    global.ResizeObserver = originalResizeObserver;
  };
};
