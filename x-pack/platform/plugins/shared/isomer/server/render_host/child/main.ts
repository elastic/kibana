/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The render process's entry: it alone loads the drawing engines (Elastic Charts' headless renderer and takumi),
// so their memory and their synchronous work stay out of Kibana's process.

// `@kbn/fs` writes only under Kibana's data directory.
/* eslint-disable-next-line @kbn/eslint/require_kbn_fs */
import { writeFileSync } from 'node:fs';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import type { DrawMessage, HostReply } from '../protocol';
import { createChartsDrawing, type ChartsDrawing } from './charts_drawing';

const send = (reply: HostReply) => process.send?.(reply);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const geometry: MapGeometry = {};
let drawing: ChartsDrawing | undefined;

const draw = async (message: DrawMessage): Promise<string | Uint8Array> => {
  if (!drawing) {
    throw new Error('the render process has no drawing');
  }
  switch (message.format) {
    case 'html':
      return drawing.drawHtml(message.composition, message.options);
    case 'png':
      return drawing.drawPng(message.composition, message.options);
    case 'pdf':
      return drawing.drawPdf(message.composition, message.options);
  }
};

process.on('message', (message: DrawMessage) => {
  const { id } = message;
  Object.assign(geometry, message.geometry);
  draw(message)
    .then(
      (output): HostReply => ({
        type: 'drawn',
        id,
        output,
        // `maxRSS` is in kilobytes.
        memory: { rss: process.memoryUsage.rss(), peakRss: process.resourceUsage().maxRSS * 1024 },
      }),
      (error: unknown): HostReply => ({ type: 'error', id, error: messageOf(error) })
    )
    .then(send);
});

// Linux only: at a memory limit the kernel kills this process, which a draw survives, before Kibana's.
try {
  writeFileSync('/proc/self/oom_score_adj', '1000');
} catch {
  // No procfs, or not permitted.
}

// Without a parent there is no one to draw for.
process.on('disconnect', () => process.exit(0));

try {
  drawing = createChartsDrawing({ geometry });
  send({ type: 'ready' });
} catch (error) {
  send({ type: 'failed', error: messageOf(error) });
}
