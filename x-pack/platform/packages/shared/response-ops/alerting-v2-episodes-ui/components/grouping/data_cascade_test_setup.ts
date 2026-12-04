/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const VIEWPORT_HEIGHT = 800;
const VIEWPORT_WIDTH = 1200;

/**
 * Gives jsdom the layout metrics and scroll APIs the virtualized Data Cascade needs; without them
 * it measures a zero-height viewport and renders no rows.
 */
export const setUpDataCascadeJsdomLayout = () => {
  const sizes: Array<[string, number]> = [
    ['offsetHeight', VIEWPORT_HEIGHT],
    ['clientHeight', VIEWPORT_HEIGHT],
    ['scrollHeight', VIEWPORT_HEIGHT],
    ['offsetWidth', VIEWPORT_WIDTH],
    ['clientWidth', VIEWPORT_WIDTH],
    ['scrollWidth', VIEWPORT_WIDTH],
  ];
  for (const [prop, value] of sizes) {
    Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, value });
  }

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
};
