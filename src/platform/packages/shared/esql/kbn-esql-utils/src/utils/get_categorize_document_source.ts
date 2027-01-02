/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isSubQuery, Walker } from '@elastic/esql';
import { esqlCommandRegistry } from '@kbn/esql-language';
import { buildRenameSourceFieldMap } from './build_rename_source_field_map';
import { getQuerySummary, resolveSourceField } from './get_query_summary';
import { parseEsqlCached } from './parse_esql_cached';

interface SourceNode {
  location: { min: number; max: number };
}

interface CategorizeDocumentSource {
  /** Recount query for the histogram. Absent when the unfiltered chart can stay `FROM <index>`. */
  filteredQuery?: string;
  /** Same preserved source, including commands after the last filter that the pattern filter needs. */
  comparisonSource: string;
  summary: ReturnType<typeof getQuerySummary>;
  renames: Map<string, string>;
}

const originalText = (esql: string, node: SourceNode): string =>
  esql.slice(node.location.min, node.location.max + 1).trim();

const joinSource = (esql: string, header: SourceNode[], commands: SourceNode[]): string => {
  const headerText = header
    .map((node) => originalText(esql, node))
    .filter(Boolean)
    .join(' ');
  const commandText = commands.map((command) => originalText(esql, command)).join(' | ');
  return headerText ? `${headerText} ${commandText}` : commandText;
};

/** Returns the recountable document source. The histogram query is omitted when the chart can stay `FROM <index>`. */
export const getCategorizeDocumentSource = (
  esql: string,
  timeFieldName?: string
): CategorizeDocumentSource | undefined => {
  const { root, errors } = parseEsqlCached(esql);
  const stats = root.commands.filter(({ name }) => name === 'stats');
  if (
    errors.length ||
    stats.length !== 1 ||
    !Walker.matchAll(stats, { type: 'function', name: 'categorize' }).length
  ) {
    return;
  }

  const commands = root.commands.slice(0, root.commands.indexOf(stats[0]));
  // Counts cover every document, so a SAMPLE immediately before STATS is left out of both queries.
  if (commands.at(-1)?.name === 'sample') {
    commands.pop();
  }
  const [source, ...processing] = commands;
  if (
    !source ||
    source.args.some(isSubQuery) ||
    esqlCommandRegistry.getCommandByName(source.name)?.metadata.type !== 'source'
  ) {
    return;
  }
  if (
    processing.some(
      ({ name }) => !esqlCommandRegistry.getCommandByName(name)?.metadata.keepsSourceRows
    )
  ) {
    return;
  }

  const header = root.header ?? [];
  const prefix = joinSource(esql, header, commands);
  const summary = getQuerySummary(prefix);
  const renames = buildRenameSourceFieldMap(prefix);
  if (timeFieldName) {
    const time = resolveSourceField(timeFieldName, summary, renames);
    if (!time.isSourceFieldFilterable || time.sourceField !== timeFieldName) {
      return;
    }
  }

  const comparisonCommands = commands.filter(({ name }) => name !== 'keep' && name !== 'drop');
  const comparisonSource = joinSource(esql, header, comparisonCommands);
  const lastFilter = commands.findLastIndex(({ name }) => name === 'where');
  if (lastFilter === -1) {
    return {
      summary,
      renames,
      comparisonSource,
      // `FROM <index>` would lose the header. Other commands do not filter and can rename the time field.
      ...(header.length ? { filteredQuery: joinSource(esql, header, [source]) } : {}),
    };
  }

  // Keep filter dependencies, but not projections that can remove the bucket field.
  const filteredCommands = commands
    .slice(0, lastFilter + 1)
    .filter(({ name }) => name !== 'keep' && name !== 'drop');
  // Source resolution checks the destination of a rename, not whether it removed the bucket field.
  if (
    timeFieldName &&
    filteredCommands.some(
      (command) =>
        command.name === 'rename' &&
        Walker.matchAll([command], { type: 'column', name: timeFieldName }).length > 0
    )
  ) {
    return;
  }
  return {
    summary,
    renames,
    comparisonSource,
    filteredQuery: joinSource(esql, header, filteredCommands),
  };
};
