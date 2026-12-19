/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ComposerQuery, isColumn, isFunctionExpression, Parser, Walker } from '@elastic/esql';
import { v4 as uuidv4 } from 'uuid';
import { escapeEsqlColumnName, escapeStringValue, getCategorizeField } from '@kbn/esql-utils';

type CascadeQueryArgs = Parameters<typeof import('@kbn/esql-utils').constructCascadeQuery>[0];

const groupingCommands = (field: string, timeField?: string) => {
  const sparkline = timeField
    ? `, sparkline = SPARKLINE(COUNT(*), ${escapeEsqlColumnName(timeField)}, 40, ?_tstart, ?_tend)`
    : '';
  return `\n  | STATS count = COUNT(*)${sparkline} BY pattern = CATEGORIZE(${escapeEsqlColumnName(field)})\n  | SORT count DESC`;
};

// Mark the generated setting so the drilldown can preserve user-authored SET statements.
const groupingSetting = 'SET approximation = true; // Find patterns\n';
const pipelineStart = (esql: string, root = Parser.parse(esql).root) => {
  const offset = root.commands[0]?.location.min ?? 0;
  // Parser locations count Unicode code points, while String.slice uses UTF-16 offsets.
  return offset ? Array.from(esql).slice(0, offset).join('').length : 0;
};

const withDefaultApproximation = (esql: string) => {
  const { root } = Parser.parse(esql);
  const hasApproximation = new ComposerQuery(root)
    .getSetInstructions()
    .some(([name]) => name.toLowerCase() === 'approximation');
  if (hasApproximation) return esql;

  const offset = pipelineStart(esql, root);
  return esql.slice(0, offset) + groupingSetting + esql.slice(offset);
};

export const findPatterns = (
  esql: string,
  field: string,
  timeField?: string,
  approximate = false
) => (approximate ? withDefaultApproximation(esql) : esql) + groupingCommands(field, timeField);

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

  let source = esql.slice(0, -suffix.length);
  if (source.includes(groupingSetting)) {
    const offset = pipelineStart(source);
    if (source.slice(0, offset).endsWith(groupingSetting)) {
      source = source.slice(0, offset - groupingSetting.length) + source.slice(offset);
    }
  }
  const column = escapeEsqlColumnName(field);
  // Split CATEGORIZE separators before decoding escaped punctuation in literal search terms.
  const tokens = pattern
    .replace(/^\.\*$|^\.\*\?|\.\*\?$/g, '')
    .split('.+?')
    .map((token) => token.replace(/\\(.)/gs, '$1').trim())
    .filter(Boolean);
  if (!tokens.length) return `${source}\n  | WHERE ${column} IS NOT NULL`;

  // Match the message as runtime text so its mapped analyzer cannot discard category matches.
  const target = `TO_TEXT(TO_STRING(${column}))`;
  const terms = escapeStringValue(tokens.join(' '));
  // Highlight both sides so LIKE matches whole terms in order. Only the gaps between
  // category terms and the two ends of the pattern should act as wildcards.
  const orderedPattern =
    '*' + tokens.map((token) => token.replace(/[\\*?]/g, '\\$&')).join('*') + '*';
  const highlight = (value: string) =>
    `TOP_SNIPPETS(${value}, ${terms}, {"num_words": 0, "highlight": true, "encoder": "html"})`;
  const highlighted = escapeEsqlColumnName(`pattern_text_${uuidv4()}`);
  return [
    source,
    `WHERE MATCH(${target}, ${terms}, {"operator": "AND"})`,
    // A separate EVAL lets Elasticsearch filter with MATCH before highlighting each message.
    `EVAL ${highlighted} = ${highlight(column)}`,
    `WHERE TO_LOWER(${highlighted}) LIKE TO_LOWER(${highlight(escapeStringValue(orderedPattern))})`,
    `DROP ${highlighted}`,
  ].join('\n  | ');
};

export function getFindPatternsRowQuery({
  query,
  nodeType,
  nodePath,
  nodePathMap,
}: Pick<CascadeQueryArgs, 'query' | 'nodeType' | 'nodePath' | 'nodePathMap'>) {
  if (nodeType !== 'leaf' || nodePath.length !== 1 || nodePath[0] !== 'pattern') return;
  const field = getCategorizeField(query.esql)[0];
  const pattern = nodePathMap.pattern;
  const esql = field && pattern && getMatchingMessagesQuery(query.esql, field, pattern);
  return esql ? { ...query, esql } : undefined;
}
