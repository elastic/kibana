/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

// maplibre-gl reports a missing WebGL context as a "GPUInitializationError" ("WebGL2 is required ...")
// or, in older versions, as "Failed to initialize WebGL" followed by a JSON blob of context details.
const WEBGL_ERROR_REGEX = /webgl/i;

export function isWebGlError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const { name, message } = error as { name?: unknown; message?: unknown };
  return (
    name === 'GPUInitializationError' ||
    (typeof message === 'string' && WEBGL_ERROR_REGEX.test(message))
  );
}

export function isWebGl2Available(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) {
      return false;
    }
    // Release the probe context, browsers limit the number of live WebGL contexts
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch (e) {
    return false;
  }
}

export function getWebGlUnavailableMessage(): string {
  return i18n.translate('xpack.maps.map.webGlUnavailableErrorMessage', {
    defaultMessage:
      'Maps requires WebGL, which is not available in your browser. Enable WebGL and hardware acceleration in your browser settings, then reload the page.',
  });
}

export function getMapInitErrorMessage(error: unknown): string {
  if (isWebGlError(error)) {
    return getWebGlUnavailableMessage();
  }
  return error instanceof Error ? error.message : String(error);
}
