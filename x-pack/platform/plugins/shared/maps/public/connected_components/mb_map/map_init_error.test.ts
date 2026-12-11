/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isWebGl2Available } from './map_init_error';

describe('isWebGl2Available', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  test('is false when the browser cannot create a webgl2 context', () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null);
    expect(isWebGl2Available(false)).toBe(false);
  });

  test('is true when a webgl2 context can be created', () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({
      getExtension: () => null,
    });
    expect(isWebGl2Available(false)).toBe(true);
  });
});
