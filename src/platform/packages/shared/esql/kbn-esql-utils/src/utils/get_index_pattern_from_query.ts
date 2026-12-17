/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { BasicPrettyPrinter, Builder, isSource, isSubQuery, synth } from '@elastic/esql';
import {
  esqlCommandRegistry,
  getIndexFromPromQLParams,
  getNamedSubqueries,
  getReferencedNamedSubqueries,
  resolveNamedSubquerySources,
  type NamedSubquery,
} from '@kbn/esql-language';
import type {
  ESQLSource,
  ESQLCommand,
  ESQLAstPromqlCommand,
  ESQLAstQueryExpression,
} from '@elastic/esql/types';
import { parseEsqlCached } from './parse_esql_cached';

const INDEX_SOURCE_COMMANDS = new Set(['FROM', 'TS']);
const ALL_SOURCE_COMMANDS = new Set(
  esqlCommandRegistry.getSourceCommandNames().map((commandName) => commandName.toUpperCase())
);
const SOURCE_SELECTOR_SEPARATOR = '::';

export interface ESQLIndexPatterns {
  indexPattern: string;
  indexPatternWithoutRemoteClusterPrefix: string;
}

function getPromQLSources(commands: ESQLCommand[]): string[] {
  const promqlCommand = commands.find(({ name }) => name === 'promql');
  if (!promqlCommand) {
    return [];
  }

  const index = getIndexFromPromQLParams(promqlCommand as ESQLAstPromqlCommand);
  return index ? [index] : [];
}

function getDirectIndexSources(commands: ESQLCommand[]): ESQLSource[] {
  const sourceCommand = commands.find(({ name }) => INDEX_SOURCE_COMMANDS.has(name.toUpperCase()));
  if (!sourceCommand) {
    return [];
  }

  return (sourceCommand.args as ESQLSource[]).filter(
    (arg): arg is ESQLSource => arg.sourceType === 'index'
  );
}

function getIndexSources(
  commands: ESQLCommand[],
  namedSubqueries: readonly NamedSubquery[]
): ESQLSource[] {
  const sourceCommand = commands.find(({ name }) => INDEX_SOURCE_COMMANDS.has(name.toUpperCase()));
  if (!sourceCommand) {
    return [];
  }

  const directSources = (sourceCommand.args as ESQLSource[]).filter(
    (arg): arg is ESQLSource => arg.sourceType === 'index'
  );

  const subquerySources = sourceCommand.args
    .filter(isSubQuery)
    .flatMap((subquery) => getDirectIndexSources(subquery.child.commands));

  const sources = [...directSources, ...subquerySources];
  if (namedSubqueries.length === 0) {
    return sources;
  }

  // The resolver gets the sources collected above, in the same order, and replaces each LET
  // reference with the indices of its body and of the LETs it reads. Inline subqueries keep
  // being read one level deep, as without LET.
  return resolveNamedSubquerySources({ ...sourceCommand, args: sources }, namedSubqueries);
}

function getSourceNameWithoutRemoteClusterPrefix(source: ESQLSource): string {
  if (!source.prefix || !source.index) {
    return source.name;
  }

  const selector = source.selector ? `${SOURCE_SELECTOR_SEPARATOR}${source.selector.value}` : '';

  return `${source.index.value}${selector}`;
}

export function getIndexPatternsFromESQLQuery(esql?: string): ESQLIndexPatterns {
  if (!esql?.trim()) {
    return { indexPattern: '', indexPatternWithoutRemoteClusterPrefix: '' };
  }

  const { root } = parseEsqlCached(esql);
  const indexSources = getIndexSources(root.commands, getNamedSubqueries(root.header));
  const promqlSources = getPromQLSources(root.commands);

  const indexPattern = [...indexSources.map((source) => source.name), ...promqlSources];
  const indexPatternWithoutRemoteClusterPrefix = [
    ...indexSources.map(getSourceNameWithoutRemoteClusterPrefix),
    ...promqlSources,
  ];

  return {
    indexPattern: [...new Set(indexPattern)].join(','),
    indexPatternWithoutRemoteClusterPrefix: [
      ...new Set(indexPatternWithoutRemoteClusterPrefix),
    ].join(','),
  };
}

/** The index pattern a PROMQL command reads when it has no `index` parameter. */
export const PROMQL_DEFAULT_INDEX_PATTERN = 'metrics-*';

/**
 * The sources a FROM or TS command reads, with the sources of each subquery nested under it. A
 * `LET` binding the command reads is one of its subqueries, and a binding read more than once is
 * the same object.
 */
export interface ESQLSourceTree {
  /**
   * Source names as written, with exclusions, `cluster:` prefixes and `::` selectors. A quoted
   * list (`"logs-*,-logs-old"`) counts as each of its sources.
   */
  sources: string[];
  subqueries: ESQLSourceTree[];
}

/** Returns the tree of the LET binding a source reads, or undefined when it reads none. */
type ReadBinding = (source: ESQLSource) => ESQLSourceTree | undefined;

const findIndexSourceCommand = (commands: ESQLCommand[]): ESQLCommand | undefined =>
  commands.find(({ name }) => INDEX_SOURCE_COMMANDS.has(name.toUpperCase()));

const splitSourceName = (name: string): string[] =>
  name
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

function buildSourceTree(sourceCommand: ESQLCommand, readBinding: ReadBinding): ESQLSourceTree {
  const tree: ESQLSourceTree = { sources: [], subqueries: [] };
  for (const arg of sourceCommand.args) {
    if (isSubQuery(arg)) {
      const subqueryCommand = findIndexSourceCommand(arg.child.commands);
      if (subqueryCommand) {
        tree.subqueries.push(buildSourceTree(subqueryCommand, readBinding));
      }
    } else if (isSource(arg) && arg.sourceType === 'index') {
      const binding = readBinding(arg);
      if (binding) {
        tree.subqueries.push(binding);
      } else {
        tree.sources.push(...splitSourceName(arg.name));
      }
    }
  }
  return tree;
}

/**
 * Builds the tree of every LET binding in declaration order, each reading the trees already
 * built, so a LET chain as long as the query needs no recursion. Returns how the source command
 * reads them: by an unqualified name, the first declaration of a name winning.
 */
function getBindingReader(namedSubqueries: readonly NamedSubquery[]): ReadBinding {
  const indexByName = new Map<string, number>();
  namedSubqueries.forEach(({ name }, index) => {
    if (!indexByName.has(name)) {
      indexByName.set(name, index);
    }
  });

  const trees: ESQLSourceTree[] = [];
  // A binding reads only those declared before it; Elasticsearch rejects any other reference.
  const readBindingsBefore =
    (scope: number): ReadBinding =>
    ({ name, prefix, selector }) => {
      const index = prefix || selector ? undefined : indexByName.get(name);
      if (index === undefined) {
        return undefined;
      }
      return index < scope ? trees[index] : { sources: [], subqueries: [] };
    };

  namedSubqueries.forEach(({ query }, index) => {
    const bodyCommand = findIndexSourceCommand(query.commands);
    trees.push(
      bodyCommand
        ? buildSourceTree(bodyCommand, readBindingsBefore(index))
        : { sources: [], subqueries: [] }
    );
  });
  return readBindingsBefore(namedSubqueries.length);
}

/**
 * Returns the sources of the query's FROM or TS command as a tree, so subqueries at any depth
 * and the LET bindings the command reads keep their own sources and exclusions. For PROMQL, the
 * sources of its `index` parameter, or {@link PROMQL_DEFAULT_INDEX_PATTERN} without one. Undefined
 * when the query has no source command.
 */
export function getSourceTreeFromESQLQuery(esql?: string): ESQLSourceTree | undefined {
  if (!esql?.trim()) {
    return undefined;
  }

  const { root } = parseEsqlCached(esql);
  const sourceCommand = findIndexSourceCommand(root.commands);
  if (sourceCommand) {
    return buildSourceTree(sourceCommand, getBindingReader(getNamedSubqueries(root.header)));
  }

  if (!root.commands.some(({ name }) => name === 'promql')) {
    return undefined;
  }
  const [promqlIndex] = getPromQLSources(root.commands);
  return {
    sources: promqlIndex ? splitSourceName(promqlIndex) : [PROMQL_DEFAULT_INDEX_PATTERN],
    subqueries: [],
  };
}

/** Every source of a {@link ESQLSourceTree}, once, in query order. */
export function flattenESQLSourceTree(tree: ESQLSourceTree): string[] {
  const sources = new Set<string>();
  const visited = new Set<ESQLSourceTree>();
  // Depth-first with an explicit stack, as a LET chain can be as long as the query.
  const pending = [tree];
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (!visited.has(next)) {
      visited.add(next);
      next.sources.forEach((source) => sources.add(source));
      // Pushed in reverse, so the subqueries are visited in query order.
      for (let i = next.subqueries.length - 1; i >= 0; i--) {
        pending.push(next.subqueries[i]);
      }
    }
  }
  return [...sources];
}

/**
 * Retrieves the index pattern from an ES|QL query using AST parsing.
 * Handles both main queries and subqueries within FROM/TS commands.
 *
 * @param esql - The ES|QL query string to parse
 * @returns Comma-separated string of unique index names, or empty string if no sources found
 */
export function getIndexPatternFromESQLQuery(esql?: string): string {
  return getIndexPatternsFromESQLQuery(esql).indexPattern;
}

/**
 * @param esql - The ES|QL query string to parse
 * @param supportedSourceCommands - Source command set to match, defaults to FROM and TS
 * @returns The source command name, or an empty string if not found
 */
export function getSourceCommandFromESQLQuery(
  esql: string | undefined,
  supportedSourceCommands: Set<string> = INDEX_SOURCE_COMMANDS
): string {
  if (!esql?.trim()) {
    return '';
  }

  const { root } = parseEsqlCached(esql);
  const sourceCommand = root.commands.find(({ name }) =>
    supportedSourceCommands.has(name.toUpperCase())
  );

  return sourceCommand?.name.toUpperCase() ?? '';
}

// A DSL filter applies to every source's documents before a subquery's own commands,
// so a subquery contributes the fields of its source command.
const reduceSubqueriesToSource = (command: ESQLCommand): ESQLCommand => ({
  ...command,
  args: command.args.map((arg) =>
    isSubQuery(arg) ? { ...arg, child: reduceQueryToSource(arg.child) } : arg
  ),
});

const reduceQueryToSource = (query: ESQLAstQueryExpression): ESQLAstQueryExpression => {
  const [source] = query.commands;
  return { ...query, commands: source ? [reduceSubqueriesToSource(source)] : [] };
};

/**
 * Returns the FROM or TS command, after the LET bindings it reads (with METADATA, and each
 * subquery or binding body reduced to its source command), whose columns are the schema of the
 * queried dataset; for PROMQL, `FROM <index>` of its index parameter. `SET project_routing` is
 * left out, so the text matches the ES|QL editor's fields query; pass the routing separately.
 * Empty string if there is no such command.
 */
export function getSourceCommandQueryFromESQLQuery(esql: string | undefined): string {
  if (!esql?.trim()) {
    return '';
  }

  const { root } = parseEsqlCached(esql);
  const sourceCommand = root.commands.find(({ name }) =>
    INDEX_SOURCE_COMMANDS.has(name.toUpperCase())
  );

  if (sourceCommand) {
    // Nothing to describe yet, e.g. `FROM ` while typing.
    const hasSources = sourceCommand.args.some((arg) => isSource(arg) || isSubQuery(arg));
    if (!hasSources) {
      return '';
    }

    const namedSubqueries = getNamedSubqueries(root.header);
    const header = getReferencedNamedSubqueries(sourceCommand, namedSubqueries).map(
      ({ identifier, query }) =>
        Builder.header.command.let([
          Builder.expression.func.binary('=', [
            identifier,
            Builder.expression.parens(reduceQueryToSource(query)),
          ]),
        ])
    );

    return BasicPrettyPrinter.print({
      ...root,
      header,
      commands: [reduceSubqueriesToSource(sourceCommand)],
    });
  }

  const [promqlIndex] = getPromQLSources(root.commands);
  return promqlIndex ? synth.cmd`FROM ${promqlIndex}`.toString() : '';
}

/**
 * Retrieves the source command name from an ES|QL query,
 * matching any source command (FROM, TS, PROMQL, etc.)
 * @param esql - The ES|QL query string to parse
 * @returns The source command name, or an empty string if not found
 */
export function getAnySourceCommandFromESQLQuery(esql?: string): string {
  return getSourceCommandFromESQLQuery(esql, ALL_SOURCE_COMMANDS);
}
