/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { KibanaIsomerRuntime } from '@kbn/isomer';

/** The page a composition is drawn on. */
export interface DrawOptions {
  /** The `snapshot` frame; defaults to the runtime's card. */
  frame?: string;
  /** The page width, in CSS pixels; defaults to the frame's. */
  width?: number;
  /** The page height; defaults to the frame's estimate. */
  height?: number;
  theme?: 'light' | 'dark';
}

export interface PdfMetadata {
  title?: string;
  description?: string;
  authors?: string[];
  keywords?: string[];
  creator?: string;
  /** UTC, `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SS`. */
  creationDate?: string;
}

export type PngOptions = DrawOptions & { scale?: number };
export type PdfOptions = DrawOptions & { metadata?: PdfMetadata };

/** What draws compositions: the render process's engines, and the render host that reaches them. */
export interface Drawer {
  /** The `html` surface with its charts drawn, and the stylesheet they need. */
  drawHtml(composition: Composition, options?: Pick<DrawOptions, 'theme'>): Promise<string>;
  /** The `snapshot` surface as a PNG. `scale` 2 gives a 2x raster. */
  drawPng(composition: Composition, options?: PngOptions): Promise<Buffer>;
  /** The `snapshot` surface as a one-page PDF, the page the frame's size, with selectable text. */
  drawPdf(composition: Composition, options?: PdfOptions): Promise<Buffer>;
}

/**
 * The drawing contract on the `isomer` plugin's start contract. Every drawing happens in the render process; a
 * draw rejects when that process dies, runs out of memory or takes too long.
 */
export interface IsomerDrawing extends Drawer {
  /** The plugin's runtime, to validate what is drawn. It draws no chart itself. */
  runtime: KibanaIsomerRuntime;
}
