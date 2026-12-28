/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Real endpoint events always carry `process.pid`. Fill it where a sample omits it, so its
 * presence does not separate one kind of seeded event from another. The value is derived
 * from the process, so events of one process share it, and is a multiple of 4 as on Windows.
 */
export const withProcessPid = (
  stream: string,
  doc: Record<string, unknown>
): Record<string, unknown> => {
  const process = doc.process as { pid?: number; entity_id?: string; name?: string } | undefined;
  if (!stream.startsWith('logs-endpoint.events.') || process?.pid !== undefined) return doc;
  const key = `${process?.entity_id ?? process?.name ?? stream}`;
  const hash = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 7507, 7);
  return { ...doc, process: { ...process, pid: 1000 + 4 * hash } };
};
