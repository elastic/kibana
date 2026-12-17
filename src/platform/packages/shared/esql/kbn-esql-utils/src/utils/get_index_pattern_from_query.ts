/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import {
  BasicPrettyPrinter,
  Builder,
  isOptionNode,
  isSource,
  isSubQuery,
  synth,
  Walker,
} from '@elastic/esql';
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
  ESQLAstEqlCommand,
  ESQLAstPromqlCommand,
  ESQLAstQueryExpression,
} from '@elastic/esql/types';
import { parseEsqlCached } from './parse_esql_cached';

const INDEX_SOURCE_COMMANDS = new Set(['FROM', 'TS']);
// The commands whose leading sources are the queried indices. EQL is left out of
// INDEX_SOURCE_COMMANDS: its sources cannot be followed by ES|QL commands without its EQL query.
const INDEX_PATTERN_COMMANDS = new Set([...INDEX_SOURCE_COMMANDS, 'EQL']);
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
  const sourceCommand = commands.find(({ name }) => INDEX_PATTERN_COMMANDS.has(name.toUpperCase()));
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
  const sourceCommand = commands.find(({ name }) => INDEX_PATTERN_COMMANDS.has(name.toUpperCase()));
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
 * The sources a FROM, TS or EQL query reads, with the sources of each subquery nested under it. A
 * `LET` binding the source command reads is one of its subqueries, and a binding read more than
 * once is the same object.
 */
export interface ESQLSourceTree {
  /**
   * Source names as written, with exclusions, `cluster:` prefixes and `::` selectors. A quoted
   * list (`"logs-*,-logs-old"`) counts as each of its sources.
   */
  sources: string[];
  /** The subqueries of the source command, in query order. */
  subqueries: ESQLSourceTree[];
  /**
   * The subqueries of the other commands, such as `WHERE id IN (FROM allowed-*)`, in query order.
   * They filter rows rather than add them, so they are kept apart from `subqueries`.
   */
  processingSubqueries: ESQLSourceTree[];
}

/** Returns the tree of the LET binding a source reads, or undefined when it reads none. */
type ReadBinding = (source: ESQLSource) => ESQLSourceTree | undefined;

const createEmptySourceTree = (): ESQLSourceTree => ({
  sources: [],
  subqueries: [],
  processingSubqueries: [],
});

/** The FROM, TS or EQL command whose sources a query or subquery reads rows from. */
const findIndexSourceCommand = (commands: ESQLCommand[]): ESQLCommand | undefined =>
  commands.find(({ name }) => INDEX_PATTERN_COMMANDS.has(name.toUpperCase()));

const splitSourceName = (name: string): string[] =>
  name
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

/** The tree of a query or subquery, or undefined when it has no FROM, TS or EQL command. */
function buildSourceTree(
  commands: ESQLCommand[],
  readBinding: ReadBinding
): ESQLSourceTree | undefined {
  const sourceCommand = findIndexSourceCommand(commands);
  if (!sourceCommand) {
    return undefined;
  }

  const tree = createEmptySourceTree();
  for (const arg of sourceCommand.args) {
    if (isSubQuery(arg)) {
      const subquery = buildSourceTree(arg.child.commands, readBinding);
      if (subquery) {
        tree.subqueries.push(subquery);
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

  // A subquery with a source command is read as its own tree, with the subqueries of its own
  // pipeline; a FORK branch has none, so the walk goes on inside it.
  for (const command of commands) {
    if (command !== sourceCommand) {
      Walker.walk(command, {
        visitParens: (node, _parent, walker) => {
          const subquery = isSubQuery(node)
            ? buildSourceTree(node.child.commands, readBinding)
            : undefined;
          if (subquery) {
            tree.processingSubqueries.push(subquery);
            walker.skipChildren();
          }
        },
      });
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
      return index < scope ? trees[index] : createEmptySourceTree();
    };

  namedSubqueries.forEach(({ query }, index) => {
    trees.push(
      buildSourceTree(query.commands, readBindingsBefore(index)) ?? createEmptySourceTree()
    );
  });
  return readBindingsBefore(namedSubqueries.length);
}

/**
 * Returns the sources of a FROM, TS or EQL query as a tree, so subqueries at any depth, in the source
 * command or in other commands (`WHERE id IN (FROM allowed-*)`), and the LET bindings they read
 * keep their own sources and exclusions. For PROMQL, the sources of its `index` parameter, or
 * {@link PROMQL_DEFAULT_INDEX_PATTERN} without one. Undefined when the query has no source command.
 */
export function getSourceTreeFromESQLQuery(esql?: string): ESQLSourceTree | undefined {
  if (!esql?.trim()) {
    return undefined;
  }

  const { root } = parseEsqlCached(esql);
  if (findIndexSourceCommand(root.commands)) {
    return buildSourceTree(root.commands, getBindingReader(getNamedSubqueries(root.header)));
  }

  if (!root.commands.some(({ name }) => name === 'promql')) {
    return undefined;
  }
  const [promqlIndex] = getPromQLSources(root.commands);
  return {
    ...createEmptySourceTree(),
    sources: promqlIndex ? splitSourceName(promqlIndex) : [PROMQL_DEFAULT_INDEX_PATTERN],
  };
}

/**
 * The sources a {@link ESQLSourceTree} reads rows from, once, in query order: those of its source
 * command and of its subqueries at any depth. The sources of `processingSubqueries`, which only
 * filter the rows, are left out.
 */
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

// The EQL engine searches the mappings `FROM` reads, so `FROM` over the EQL targets has the
// dataset schema without running the EQL query.
const eqlToFromCommand = (command: ESQLAstEqlCommand): ESQLCommand =>
  Builder.command({
    name: 'from',
    args: [
      ...command.sources,
      ...command.args.filter(isOptionNode).filter(({ name }) => name === 'metadata'),
    ],
  });

const toIndexSourceCommand = (command: ESQLCommand): ESQLCommand =>
  command.name === 'eql' ? eqlToFromCommand(command as ESQLAstEqlCommand) : command;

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
  return {
    ...query,
    commands: source ? [reduceSubqueriesToSource(toIndexSourceCommand(source))] : [],
  };
};

/**
 * Returns the FROM or TS command, after the LET bindings it reads (with METADATA, and each
 * subquery or binding body reduced to its source command), whose columns are the schema of the
 * queried dataset; for EQL, `FROM` over its targets with its METADATA; for PROMQL, `FROM <index>`
 * of its index parameter. `SET project_routing` is left out, so the text matches the ES|QL
 * editor's fields query; pass the routing separately. Empty string if there is no such command.
 */
export function getSourceCommandQueryFromESQLQuery(esql: string | undefined): string {
  if (!esql?.trim()) {
    return '';
  }

  const { root } = parseEsqlCached(esql);
  const command = root.commands.find(({ name }) => INDEX_PATTERN_COMMANDS.has(name.toUpperCase()));
  const sourceCommand = command && toIndexSourceCommand(command);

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
