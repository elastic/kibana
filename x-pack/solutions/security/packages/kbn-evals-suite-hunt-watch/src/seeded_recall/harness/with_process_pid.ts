/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Real endpoint events always carry `process.pid`. Fill it where a sample omits it, so its
 * presence does not separate one kind of seeded event from another. The value is derived
 * from the sample and the process: events of one process in a sample share it, as do the
 * two sides of a twin pair. Windows ids are multiples of 4; other systems have no such rule.
 */
export const withProcessPid = (
  sample: string,
  stream: string,
  doc: Record<string, unknown>
): Record<string, unknown> => {
  const process = doc.process as { pid?: number; entity_id?: string; name?: string } | undefined;
  if (!stream.startsWith('logs-endpoint.events.') || process?.pid !== undefined) return doc;
  const windows = (doc.host as { os?: { type?: string } } | undefined)?.os?.type === 'windows';
  const key = `${sample} ${process?.entity_id ?? process?.name ?? stream}`;
  const hash = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 7507, 7);
  return { ...doc, process: { ...process, pid: 1000 + (windows ? 4 : 1) * hash } };
};
