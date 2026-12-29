/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Error code for a render-limit rejection, matched by the retry filter so we don't retry it. */
export const RENDER_LIMIT_ERROR_CODE = 'renderLimitExceeded';

/** Thrown by the bounded renderer when a template exceeds its work, output, or nesting budget. */
export class MustacheRenderLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MustacheRenderLimitError';
  }
}
