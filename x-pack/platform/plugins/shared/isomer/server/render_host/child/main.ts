/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The render process's entry: it alone loads the chart engine, so its memory and synchronous work stay out of
// Kibana's process.

import type { DrawMessage, HostReply } from '../protocol';
import { createChartsDrawing } from './charts_drawing';

const send = (reply: HostReply) => process.send?.(reply);
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Without a parent there is no one to draw for.
process.on('disconnect', () => process.exit(0));

try {
  const drawing = createChartsDrawing();
  process.on('message', ({ id, composition, options }: DrawMessage) => {
    drawing.drawHtml(composition, options).then(
      (output) => send({ type: 'drawn', id, output }),
      (error: unknown) => send({ type: 'error', id, error: messageOf(error) })
    );
  });
  send({ type: 'ready' });
} catch (error) {
  send({ type: 'failed', error: messageOf(error) });
}
