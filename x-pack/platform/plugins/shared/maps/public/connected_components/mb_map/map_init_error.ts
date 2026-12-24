/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

// Requests the context with the attributes maplibre-gl uses, so this check and the real map agree.
export function isWebGl2Available(preserveDrawingBuffer: boolean): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2', {
      alpha: true,
      depth: true,
      stencil: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer,
    });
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
