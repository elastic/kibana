/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isIsoDateTime } from '../../common/iso_date_time';
import { SESSION_TURN_ID_PREFIX } from './ids';

const MAX_LABEL_CHARS = 120;

/** The first line of a text, trimmed and capped; undefined when it is empty. */
export const labelOf = (text: string | undefined): string | undefined => {
  const [firstLine = ''] = (text ?? '').trim().split(/\r?\n/);
  const line = firstLine.trim();
  if (line.length === 0) {
    return undefined;
  }
  return line.length > MAX_LABEL_CHARS ? `${line.slice(0, MAX_LABEL_CHARS)} […]` : line;
};

/**
 * The label of a `derived_from` reference to a memory: its title, or for a session turn the time
 * it ended, so the turn's text never leaves the memory.
 */
export const memoryLabelOf = ({
  id,
  title,
  updated_at: updatedAt,
}: {
  id: string;
  title?: unknown;
  updated_at?: string;
}): string | undefined => {
  if (!id.startsWith(SESSION_TURN_ID_PREFIX)) {
    return labelOf(typeof title === 'string' ? title : undefined);
  }
  return isIsoDateTime(updatedAt) ? updatedAt : undefined;
};

/** The label of each memory that has one, by id. */
export const memoryLabelsOf = (
  memories: ReadonlyArray<Parameters<typeof memoryLabelOf>[0]>
): Map<string, string> =>
  new Map(
    memories.flatMap((memory) => {
      const label = memoryLabelOf(memory);
      return label !== undefined ? [[memory.id, label] as const] : [];
    })
  );
