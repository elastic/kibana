/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Composition } from '@elastic/isomer-sdk';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import type { DrawOptions, PdfOptions, PngOptions } from '../drawing';

interface Draw<Format extends string, Options> {
  type: 'draw';
  id: number;
  format: Format;
  composition: Composition;
  options: Options;
  /** Boundary files the render process has not been sent yet. */
  geometry?: MapGeometry;
}

export type DrawMessage =
  | Draw<'html', Pick<DrawOptions, 'theme'>>
  | Draw<'png', PngOptions>
  | Draw<'pdf', PdfOptions>;

/** What a caller asks to be drawn: a {@link DrawMessage} without what the render host adds to it. */
export type DrawRequest = DrawMessage extends infer Message
  ? Message extends DrawMessage
    ? Omit<Message, 'type' | 'id' | 'geometry'>
    : never
  : never;

/** The render process's resident memory, in bytes: now, and its high-water mark since it started. */
export interface HostMemory {
  rss: number;
  peakRss: number;
}

export type HostReply =
  | { type: 'ready' }
  | { type: 'failed'; error: string }
  | { type: 'drawn'; id: number; output: string | Uint8Array; memory: HostMemory }
  | { type: 'error'; id: number; error: string };
