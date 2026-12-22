/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAsExpression, isSource, Parser, walk } from '@elastic/esql';
import type { ESQLSource } from '@elastic/esql/types';
import type { monaco } from '@kbn/code-editor';
import { formatEsqlSources } from '@kbn/esql-utils';

function getLookupTargets(query: string) {
  const targets: Array<{ name: string; location: ESQLSource['location'] }> = [];
  walk(Parser.parse(query).root, {
    visitCommand(command) {
      if (command.name !== 'join' || command.commandType !== 'lookup') return;
      const first = command.args[0];
      const source = isAsExpression(first) ? first.args[0] : first;
      if (isSource(source) && source.index) {
        targets.push({ name: source.index.valueUnquoted, location: source.index.location });
      }
    },
  });
  return targets;
}

function replaceTarget(
  query: string,
  location: ESQLSource['location'],
  createdIndexName: string
): string {
  // Parser locations count code points. Preserve the surrounding text even for unfinished pipelines.
  const chars = Array.from(query);
  chars.splice(location.min, location.max - location.min + 1, formatEsqlSources(createdIndexName));
  return chars.join('');
}

export function appendIndexToJoinCommandByName(
  query: string,
  targetName: string,
  createdIndexName: string
): string {
  const name = targetName.trim();
  if (!createdIndexName || name === createdIndexName) return query;

  const matches = getLookupTargets(query).filter((target) => target.name === name);
  if (matches.length !== 1) return query;
  return replaceTarget(query, matches[0].location, createdIndexName);
}

export function appendIndexToJoinCommandByPosition(
  query: string,
  { lineNumber, column }: monaco.Position,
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

  const prefix = query.slice(0, offset);
  const cursor = Array.from(prefix).length;
  const chars = Array.from(query);
  const target = getLookupTargets(query).find(
    ({ location }) =>
      cursor <= location.max + 1 &&
      (cursor >= location.min || chars.slice(cursor, location.min).join('').trim() === '')
  );
  if (target) {
    if (target.name === createdIndexName) return query;
    return replaceTarget(query, target.location, createdIndexName);
  }

  // An empty nested LOOKUP JOIN can consume the outer ON during parser recovery.
  // Only accept the insertion if the new index parses as a lookup target at the cursor.
  const suffix = query.slice(offset);
  const separator = /^ON\b/i.test(suffix) ? ' ' : '';
  const edited = prefix + formatEsqlSources(createdIndexName) + separator + suffix;
  const inserted = getLookupTargets(edited).some(
    ({ name, location }) => location.min === cursor && name === createdIndexName
  );
  return inserted ? edited : query;
}
