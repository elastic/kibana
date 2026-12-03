/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isColumn, isFunctionExpression, Parser, Walker } from '@elastic/esql';
import { v4 as uuidv4 } from 'uuid';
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

  const source = esql.slice(0, -suffix.length);
  const column = escapeEsqlColumnName(field);
  // Split CATEGORIZE separators before decoding escaped punctuation in literal search terms.
  const tokens = pattern
    .replace(/^\.\*$|^\.\*\?|\.\*\?$/g, '')
    .split('.+?')
    .map((token) => token.replace(/\\(.)/gs, '$1').trim())
    .filter(Boolean);
  if (!tokens.length) return `${source}\n  | WHERE ${column} IS NOT NULL`;

  // Use the index for a simple source. Later pipeline stages can limit rows or redefine the field.
  const commands = Parser.parse(source).root.commands;
  const indexed =
    commands[0]?.name === 'from' &&
    commands.slice(1).every(({ name }) => ['where', 'sort', 'keep', 'drop'].includes(name));
  const target = indexed ? column : `TO_TEXT(TO_STRING(${column}))`;
  const terms = escapeStringValue(tokens.join(' '));
  const stages = [source, `WHERE MATCH(${target}, ${terms}, {"operator": "AND"})`];

  // MATCH requires every term in any order. TOP_SNIPPETS marks whole terms so LOCATE can
  // check their order across gaps without counting "payment" inside "prepayment".
  const highlight = (value: string) =>
    `TOP_SNIPPETS(${value}, ${terms}, {"num_words": 0, "highlight": true, "encoder": "html"})`;
  const remaining = escapeEsqlColumnName(`pattern_text_${uuidv4()}`);
  stages.push(`EVAL ${remaining} = ${highlight(column)}`);
  tokens.forEach((token, index) => {
    const needle = /^[A-Za-z0-9]+$/.test(token)
      ? escapeStringValue(`<em>${token}</em>`)
      : highlight(escapeStringValue(token));
    const position = `LOCATE(${remaining}, ${needle})`;
    stages.push(`WHERE ${position} > 0`);
    if (index < tokens.length - 1) {
      stages.push(`EVAL ${remaining} = SUBSTRING(${remaining}, ${position} + LENGTH(${needle}))`);
    }
  });
  stages.push(`DROP ${remaining}`);
  return stages.join('\n  | ');
};
