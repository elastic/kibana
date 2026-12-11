/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getMapInitErrorMessage,
  getWebGlUnavailableMessage,
  isWebGl2Available,
  isWebGlError,
} from './map_init_error';

describe('getMapInitErrorMessage', () => {
  test('replaces the raw WebGL JSON blob with a readable message', () => {
    const error = new Error(
      'Failed to initialize WebGL.{"requestedAttributes":{"alpha":true,"depth":true},"statusMessage":"Could not create a WebGL context","type":"webglcontextcreationerror"}'
    );
    const message = getMapInitErrorMessage(error);
    expect(message).toEqual(getWebGlUnavailableMessage());
    expect(message).not.toContain('{');
  });

  test('recognizes maplibre GPUInitializationError', () => {
    const error = new Error('GPU is not available');
    error.name = 'GPUInitializationError';
    expect(getMapInitErrorMessage(error)).toEqual(getWebGlUnavailableMessage());
  });

  test('keeps other error messages unchanged', () => {
    expect(getMapInitErrorMessage(new Error('Something else went wrong'))).toEqual(
      'Something else went wrong'
    );
  });

  test('handles non-Error values', () => {
    expect(getMapInitErrorMessage('boom')).toEqual('boom');
    expect(isWebGlError(undefined)).toBe(false);
  });
});

describe('isWebGl2Available', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  test('is false when the browser cannot create a webgl2 context', () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue(null);
    expect(isWebGl2Available()).toBe(false);
  });

  test('is true when a webgl2 context can be created', () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({
      getExtension: () => ({ loseContext: jest.fn() }),
    });
    expect(isWebGl2Available()).toBe(true);
  });

  test('releases the probe context', () => {
    const loseContext = jest.fn();
    const getExtension = jest.fn().mockReturnValue({ loseContext });
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({ getExtension });
    expect(isWebGl2Available()).toBe(true);
    expect(getExtension).toHaveBeenCalledWith('WEBGL_lose_context');
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  test('is still true when the context cannot be released', () => {
    HTMLCanvasElement.prototype.getContext = jest.fn().mockReturnValue({
      getExtension: () => null,
    });
    expect(isWebGl2Available()).toBe(true);
  });
});
