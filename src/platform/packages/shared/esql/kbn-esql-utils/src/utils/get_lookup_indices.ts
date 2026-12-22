/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ESQLSource } from '@elastic/esql/types';
import { isAsExpression, isSource, walk } from '@elastic/esql';
import {
  createEditorLocationMapper,
  COORDINATOR_LOOKUP_JOIN_PREFIX,
  findNamedSubqueryForSource,
  getNamedSubqueries,
} from '@kbn/esql-language';
import { parseEsqlCached } from './parse_esql_cached';

interface LookupJoinTarget {
  name: string;
  location: ESQLSource['location'];
}

/** Returns each lookup index and its editor position, excluding LET references. */
export function getLookupJoinTargets(esqlQuery: string): LookupJoinTarget[] {
  const targets: LookupJoinTarget[] = [];
  const { root } = parseEsqlCached(esqlQuery);
  const namedSubqueries = getNamedSubqueries(root.header);
  const toEditorLocation = createEditorLocationMapper(esqlQuery);
  walk(root, {
    visitCommand(command) {
      if (command.name !== 'join' || command.commandType !== 'lookup') return;
      const first = command.args[0];
      const source = isAsExpression(first) ? first.args[0] : first;
      if (
        !isSource(source) ||
        !source.name ||
        findNamedSubqueryForSource(source, namedSubqueries)
      ) {
        return;
      }

      const isCoordinator = source.prefix?.valueUnquoted === COORDINATOR_LOOKUP_JOIN_PREFIX;
      const { name, location } =
        isCoordinator && source.index?.valueUnquoted
          ? { name: source.index.valueUnquoted, location: source.index.location }
          : source;
      targets.push({ name, location: toEditorLocation?.(location) ?? location });
    },
  });
  return targets;
}

/** Returns unique lookup index names in query order. */
export function getLookupIndicesFromQuery(esqlQuery: string): string[] {
  return [...new Set(getLookupJoinTargets(esqlQuery).map(({ name }) => name))];
}
