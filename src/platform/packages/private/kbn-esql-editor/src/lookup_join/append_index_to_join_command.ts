/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';
import { formatEsqlSources, getLookupJoinTargets } from '@kbn/esql-utils';

function replaceTarget(query: string, start: number, end: number, indexName: string): string {
  return query.slice(0, start) + formatEsqlSources(indexName) + query.slice(end);
}

export function appendIndexToJoinCommandByName(
  query: string,
  targetName: string,
  createdIndexName: string,
  targetStart?: number
): string {
  const name = targetName.trim();
  if (!createdIndexName || name === createdIndexName) return query;

  const matches = getLookupJoinTargets(query).filter(
    (item) => item.name === name && (targetStart === undefined || item.location.min === targetStart)
  );
  if (matches.length !== 1) return query;
  const [target] = matches;

  return replaceTarget(query, target.location.min, target.location.max + 1, createdIndexName);
}

export function appendIndexToJoinCommandByPosition(
  query: string,
  { lineNumber, column }: Pick<monaco.Position, 'lineNumber' | 'column'>,
  createdIndexName: string
): string {
  if (!createdIndexName) return query;

  const lines = query.split('\n');
  const line = lines[lineNumber - 1];
  if (line === undefined || column < 1 || column > line.length + 1) return query;

  let offset = column - 1;
  for (let i = 0; i < lineNumber - 1; i++) {
    offset += lines[i].length + 1;
  }

  const target = getLookupJoinTargets(query).find(
    ({ location }) =>
      offset <= location.max + 1 &&
      (offset >= location.min || query.slice(offset, location.min).trim() === '')
  );
  if (target) {
    if (target.name === createdIndexName) return query;
    return replaceTarget(query, target.location.min, target.location.max + 1, createdIndexName);
  }

  // An empty nested target can change how the parser groups the outer pipeline.
  // Verify the insertion against the edited text and preserve everything around it.
  const suffix = query.slice(offset);
  const separator = /^ON\b/i.test(suffix) ? ' ' : '';
  const edited = query.slice(0, offset) + formatEsqlSources(createdIndexName) + separator + suffix;
  const inserted = getLookupJoinTargets(edited).some(
    ({ name, location }) => location.min === offset && name === createdIndexName
  );
  return inserted ? edited : query;
}
