/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isColumn, isFunctionExpression, Parser, Walker } from '@elastic/esql';
import { escapeEsqlColumnName, escapeStringValue } from '@kbn/esql-utils';

const groupingCommands = (field: string, timeField?: string) => {
  const sparkline = timeField
    ? `, sparkline = SPARKLINE(COUNT(*), ${escapeEsqlColumnName(timeField)}, 40, ?_tstart, ?_tend)`
    : '';
  return `\n  | STATS count = COUNT(*)${sparkline} BY pattern = CATEGORIZE(${escapeEsqlColumnName(field)})\n  | SORT count DESC`;
};

export const findPatterns = (esql: string, field: string, timeField?: string) =>
  esql + groupingCommands(field, timeField);

export const getMatchingMessagesQuery = (
  esql: string,
  field: string,
  pattern: string
): string | undefined => {
  let suffix = groupingCommands(field);
  if (!esql.endsWith(suffix)) {
    const stats = Parser.parse(esql).root.commands.at(-2);
    const sparkline =
      stats?.name === 'stats' && Walker.match(stats, { type: 'function', name: 'sparkline' });
    if (!sparkline || !isFunctionExpression(sparkline) || !isColumn(sparkline.args[1])) {
      return undefined;
    }
    suffix = groupingCommands(field, sparkline.args[1].parts.join('.'));
    if (!esql.endsWith(suffix)) {
      return undefined;
    }
  }

  // RLIKE uses Lucene regexes. Drop lazy modifiers and escape Lucene-only operators in tokens.
  const regex = pattern.replace(/(\.[*+])\?/g, '$1').replace(/[@#&~<>"]/g, '\\$&');
  const source = esql.slice(0, -suffix.length);
  return `${source}\n  | WHERE ${escapeEsqlColumnName(field)} RLIKE ${escapeStringValue(regex)}`;
};
