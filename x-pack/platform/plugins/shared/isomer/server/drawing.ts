/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { KibanaIsomerRuntime } from '@kbn/isomer';

export interface DrawOptions {
  theme?: 'light' | 'dark';
}

/** What draws compositions with their charts drawn. */
export interface Drawer {
  /** The `html` surface with its charts drawn by Elastic Charts, and the stylesheet they need. */
  drawHtml(composition: Composition, options?: DrawOptions): Promise<string>;
}

/**
 * Server drawing on the `isomer` plugin's start contract. Every drawing happens in the render process; a draw
 * rejects when that process dies, runs out of memory or takes too long.
 */
export interface IsomerDrawing extends Drawer {
  /** The plugin's runtime, to validate what is drawn. It draws no chart itself. */
  runtime: KibanaIsomerRuntime;
}
