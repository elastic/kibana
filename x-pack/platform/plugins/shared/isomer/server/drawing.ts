/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';

export interface DrawOptions {
  theme?: 'light' | 'dark';
}

/** Renders a composition on the `html` surface with its charts drawn by Elastic Charts, and the stylesheet they need. */
export type DrawHtml = (composition: Composition, options?: DrawOptions) => Promise<string>;
