/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BasicPrettyPrinter,
  Builder,
  isBinaryExpression,
  Parser,
  walk,
  Walker,
  type WalkerAstNode,
} from '@elastic/esql';
import type {
  ESQLAstItem,
  ESQLAstQueryExpression,
  ESQLBinaryExpression,
  ESQLCommand,
  ESQLCommandOption,
  ESQLFunction,
  ESQLSingleAstItem,
  ESQLSource,
  ESQLStringLiteral,
} from '@elastic/esql/types';

// ---------------------------------------------------------------------------
// Internal helpers — shared parsing, type-guarding, and printing logic
// ---------------------------------------------------------------------------

function parseFromCommand(esql: string) {
  const { root } = Parser.parse(esql);
  const fromCmd = root.commands.find(
    (cmd): cmd is ESQLCommand => 'name' in cmd && cmd.name === 'from'
  );
  return { root, fromCmd };
}

function isIndexSource(arg: ESQLCommand['args'][number]): arg is ESQLSource {
  return (
    !Array.isArray(arg) &&
    'type' in arg &&
    arg.type === 'source' &&
    (arg as ESQLSource).sourceType === 'index'
  );
}

type MetadataOption = ESQLCommandOption & { name: 'metadata' };

function isMetadataOption(arg: ESQLAstItem): arg is MetadataOption {
  return !Array.isArray(arg) && arg.type === 'option' && arg.name === 'metadata';
}

function printWithUpdatedFrom(
  root: ReturnType<typeof parseFromCommand>['root'],
  fromCmd: ESQLCommand,
  newArgs: ESQLCommand['args']
): string {
  const updatedCommands = root.commands.map((cmd) =>
    cmd === fromCmd ? { ...cmd, args: newArgs } : cmd
  );
  return BasicPrettyPrinter.print(Builder.expression.query(updatedCommands as ESQLCommand[]));
}

interface TimeBucketInfo {
  value: number;
  unit: string;
  targetField: string;
}

function findBucketFunction(commands: WalkerAstNode): ESQLFunction | null {
  let found: ESQLFunction | null = null;
  walk(commands, {
    visitFunction: (node, _ctx, walker) => {
      if (!found && (node.name === 'bucket' || node.name === 'tbucket')) {
        found = node;
        walker.abort();
      }
    },
  });
  return found;
}

function isTimeSpanLiteral(node: ESQLAstItem): node is ESQLSingleAstItem & {
  literalType: 'time_duration' | 'date_period';
  quantity: number;
  unit: string;
} {
  if (Array.isArray(node) || !('type' in node) || node.type !== 'literal') return false;
  const { literalType } = node as { literalType: string };
  return literalType === 'time_duration' || literalType === 'date_period';
}

function extractTimeBucketInfo(commands: WalkerAstNode): TimeBucketInfo | null {
  const bucketFn = findBucketFunction(commands);
  if (!bucketFn) return null;

  const targetArg = bucketFn.args[0];
  const targetField =
    targetArg && !Array.isArray(targetArg) && 'type' in targetArg && targetArg.type === 'column'
      ? (targetArg as { name: string }).name
      : null;

  const intervalArg = bucketFn.args[1];
  if (!intervalArg || Array.isArray(intervalArg)) return null;

  if (isTimeSpanLiteral(intervalArg)) {
    const { quantity, unit } = intervalArg;
    if (quantity > 0 && targetField) {
      return { value: quantity, unit, targetField };
    }
  }

  return null;
}

function tryParseEsql(esql: string) {
  try {
    return { root: Parser.parse(esql).root, parsed: true as const };
  } catch {
    return { root: null, parsed: false as const };
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

const UNMAPPED_FIELDS_DIRECTIVE = 'SET unmapped_fields="LOAD";\n';

/**
 * Prepends the `SET unmapped_fields="LOAD";` directive to an ES|QL query.
 * This tells ES|QL to load unmapped fields from `_source` as keyword
 * instead of raising "Unknown column" errors.
 */
export function withUnmappedFieldsDirective(query: string): string {
  return `${UNMAPPED_FIELDS_DIRECTIVE}${query}`;
}

/**
 * Builds the ES|QL AST node for `METADATA _id, _source`.
 * Shared across all locations that construct or augment FROM commands.
 */
export function buildMetadataOption() {
  return Builder.option({
    name: 'METADATA',
    args: [
      Builder.expression.column({ args: [Builder.identifier({ name: '_id' })] }),
      Builder.expression.column({ args: [Builder.identifier({ name: '_source' })] }),
    ],
  });
}

/**
 * Parses the given ES|QL query string and returns the first argument of
 * the WHERE command as an AST node, or `undefined` when no WHERE clause
 * is present (or the argument is an unexpected array).
 */
export function extractWhereExpression(esql: string): ESQLSingleAstItem | undefined {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return undefined;
  const whereCmd = root.commands.find(
    (cmd): cmd is ESQLCommand => 'name' in cmd && cmd.name === 'where'
  );
  const expr = whereCmd?.args[0];
  if (!expr || Array.isArray(expr)) return undefined;
  return expr as ESQLSingleAstItem;
}

/**
 * Ensures the ES|QL query contains `METADATA _id, _source` in its FROM
 * clause. Returns the query unchanged if METADATA is already present.
 */
export function ensureMetadata(esql: string): string {
  const { root, fromCmd } = parseFromCommand(esql);
  if (!fromCmd) return esql;

  if (fromCmd.args.some(isMetadataOption)) return esql;

  return printWithUpdatedFrom(root, fromCmd, [...fromCmd.args, buildMetadataOption()]);
}

/**
 * Normalizes an ES|QL query string by parsing it into an AST and
 * pretty-printing it back. This strips comments, collapses whitespace,
 * and uppercases command/keyword names so that two syntactically
 * equivalent queries produce the same string.
 */
export function normalizeEsqlQuery(esql: string): string {
  const { root } = Parser.parse(esql);
  return BasicPrettyPrinter.print(root);
}

// ---------------------------------------------------------------------------
// Commutative normalization — sorts AND/OR operands so that
// `WHERE a AND b` and `WHERE b AND a` produce the same canonical string.
// ---------------------------------------------------------------------------

function printItem(item: ESQLAstItem): string {
  if (Array.isArray(item)) {
    return item.length === 1 ? printItem(item[0]) : item.map(printItem).join(', ');
  }
  return BasicPrettyPrinter.expression(item);
}

function isCommutativeOp(node: unknown): node is ESQLBinaryExpression<'and' | 'or'> {
  return isBinaryExpression(node) && (node.name === 'and' || node.name === 'or');
}

/**
 * Flattens a left-associative AND/OR chain into its leaf operands.
 * E.g. `AND(AND(a, b), c)` → `[a, b, c]`.
 */
function flattenCommutativeChain(
  node: ESQLBinaryExpression<'and' | 'or'>,
  opName: string
): ESQLAstItem[] {
  const operands: ESQLAstItem[] = [];
  for (const arg of node.args) {
    const item = Array.isArray(arg) ? arg[0] : arg;
    if (isCommutativeOp(item) && item.name === opName) {
      operands.push(...flattenCommutativeChain(item, opName));
    } else {
      operands.push(arg);
    }
  }
  return operands;
}

/**
 * Collects all binary-expression nodes in a commutative AND/OR tree
 * so they can be re-wired with sorted operands. Walks both children
 * to handle right-nested trees (e.g. `AND(a, AND(b, c))`) in addition
 * to the default left-associative parse trees.
 */
function collectChainSpine(
  node: ESQLBinaryExpression<'and' | 'or'>,
  opName: string
): ESQLBinaryExpression<'and' | 'or'>[] {
  const spine: ESQLBinaryExpression<'and' | 'or'>[] = [node];
  for (const arg of node.args) {
    const child = Array.isArray(arg) ? arg[0] : arg;
    if (isCommutativeOp(child) && child.name === opName) {
      spine.push(...collectChainSpine(child, opName));
    }
  }
  return spine;
}

/**
 * Sorts the operands of a commutative AND/OR chain in-place.
 * After sorting, the existing AST spine nodes are re-wired so that
 * `BasicPrettyPrinter.print` produces a deterministic operand order.
 */
function sortChainInPlace(node: ESQLBinaryExpression<'and' | 'or'>): void {
  const opName = node.name;
  const operands = flattenCommutativeChain(node, opName);
  if (operands.length <= 1) return;

  operands.sort((a, b) => {
    return printItem(a).localeCompare(printItem(b));
  });

  const spine = collectChainSpine(node, opName);
  // spine is [outermost, …, innermost]; reverse so index 0 is innermost
  spine.reverse();

  // Innermost node gets the first two operands
  spine[0].args = [operands[0], operands[1]];
  // Each subsequent node gets [previous spine node, next operand]
  for (let i = 1; i < spine.length; i++) {
    spine[i].args = [spine[i - 1], operands[i + 1]];
  }
}

/**
 * Bottom-up walk of an AST item: recurse into children first, then
 * sort commutative ops at the current level. This ensures inner
 * AND/OR expressions are canonicalized before being used as sort
 * keys for outer expressions.
 */
function sortCommutativeItem(item: ESQLAstItem): void {
  if (Array.isArray(item)) {
    item.forEach(sortCommutativeItem);
    return;
  }
  if ('args' in item && Array.isArray(item.args)) {
    item.args.forEach(sortCommutativeItem);
  }
  if (isCommutativeOp(item)) {
    sortChainInPlace(item);
  }
}

function sortCommutativeOps(root: ESQLAstQueryExpression): void {
  for (const cmd of root.commands) {
    cmd.args.forEach(sortCommutativeItem);
  }
}

/**
 * Like {@link normalizeEsqlQuery} but never throws and additionally
 * sorts commutative AND/OR operands so that `WHERE a AND b` and
 * `WHERE b AND a` produce the same canonical string. Falls back to
 * whitespace normalization when the parser cannot handle the input.
 */
export function normalizeEsqlSafe(esql: string): string {
  try {
    const { root } = Parser.parse(esql);
    sortCommutativeOps(root);
    return BasicPrettyPrinter.print(root);
  } catch {
    return esql.replace(/\s+/g, ' ').trim();
  }
}

/**
 * Returns `true` when two ES|QL query strings are semantically
 * equivalent after deep AST-based normalization (including
 * commutative AND/OR operand ordering).
 */
export function hasSameEsql(a: string, b: string): boolean {
  return normalizeEsqlSafe(a) === normalizeEsqlSafe(b);
}

/**
 * Returns the list of index source names from the FROM clause of an
 * ES|QL query. Returns an empty array when there is no FROM clause.
 */
export function getFromSources(esql: string): string[] {
  const { fromCmd } = parseFromCommand(esql);
  if (!fromCmd) return [];
  return fromCmd.args.filter(isIndexSource).map((source) => source.name);
}

/**
 * Replaces all index sources in the FROM clause with `newSources`,
 * preserving any non-source arguments (e.g. METADATA options).
 * Returns the query unchanged when there is no FROM clause.
 */
export function replaceFromSources(esql: string, newSources: string[]): string {
  const { root, fromCmd } = parseFromCommand(esql);
  if (!fromCmd) return esql;

  const nonSourceArgs = fromCmd.args.filter((arg) => !isIndexSource(arg));
  const sourceArgs = newSources.map((s) => Builder.expression.source.index(s));
  return printWithUpdatedFrom(root, fromCmd, [...sourceArgs, ...nonSourceArgs]);
}

const FILTER_ONLY_COMMANDS = new Set(['from', 'where']);

export type QueryShape = 'filter_only' | 'other' | 'unparseable';

/** `filter_only` is `FROM` plus zero or more `WHERE` with no subquery; `other` parses but does more. */
export function getQueryShape(esql: string): QueryShape {
  const trimmed = esql.trim();
  if (!trimmed) return 'unparseable';

  // `Parser.parse` never throws; syntax errors land in `errors`.
  const { root, errors } = Parser.parse(trimmed);
  if (errors.length > 0) return 'unparseable';

  if (root.commands[0]?.name.toLowerCase() !== 'from') return 'other';
  // A subquery, in `FROM` or in a `WHERE … IN (…)`, can hold any command and read any source.
  if (Walker.matchAll(root, { type: 'query' }).some((query) => query !== root)) return 'other';

  return root.commands.every(({ name }) => FILTER_ONLY_COMMANDS.has(name.toLowerCase()))
    ? 'filter_only'
    : 'other';
}

/** Whether the ES|QL query only selects documents; fails closed on a query that does not parse. */
export function isFilterOnlyQuery(esql: string): boolean {
  return getQueryShape(esql) === 'filter_only';
}

export interface OverBroadMatchPredicate {
  field: string;
  value: string;
  operator: ':' | 'MATCH';
}

function isKeywordLiteral(node: ESQLAstItem | undefined): node is ESQLStringLiteral {
  return (
    !!node &&
    !Array.isArray(node) &&
    'type' in node &&
    node.type === 'literal' &&
    node.literalType === 'keyword'
  );
}

function getUnquotedLiteral(node: ESQLAstItem | undefined): string | null {
  return isKeywordLiteral(node) ? node.valueUnquoted : null;
}

function matchOptionsForceAndOperator(node: ESQLAstItem | undefined): boolean {
  if (!node || Array.isArray(node) || !('type' in node) || node.type !== 'map') return false;
  return node.entries.some(
    (entry) =>
      getUnquotedLiteral(entry.key)?.toLowerCase() === 'operator' &&
      getUnquotedLiteral(entry.value)?.toLowerCase() === 'and'
  );
}

function getColumnName(node: ESQLAstItem | undefined): string {
  if (!node || Array.isArray(node)) return '<field>';
  return BasicPrettyPrinter.expression(node as ESQLSingleAstItem);
}

type FullTextOperator = ':' | 'MATCH' | 'MATCH_PHRASE';

const FULL_TEXT_CALL_NAMES: Record<string, FullTextOperator> = {
  match: 'MATCH',
  match_phrase: 'MATCH_PHRASE',
};

/** The full-text operator a function node represents, or null when it is any other function. */
function getFullTextOperator(fn: ESQLFunction): FullTextOperator | null {
  if (fn.name === ':') {
    // `:` is also used by non-predicate syntax; only the binary form is the match operator.
    return fn.subtype === 'binary-expression' ? ':' : null;
  }
  return FULL_TEXT_CALL_NAMES[fn.name] ?? null;
}

function isColumnNode(node: ESQLAstItem | undefined): boolean {
  return !!node && !Array.isArray(node) && 'type' in node && node.type === 'column';
}

/**
 * Finds multi-word `:` / `MATCH` predicates - ORed term-by-term on text, an over-match.
 * Mapping-blind on purpose: a field's type is ambiguous across backing indices, and the fix
 * `MATCH_PHRASE` is safe either way.
 */
export function findOverBroadMatchPredicates(esql: string): OverBroadMatchPredicate[] {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return [];

  const issues: OverBroadMatchPredicate[] = [];
  walk(root, {
    visitFunction: (fn) => {
      const operator = getFullTextOperator(fn);
      if (operator !== ':' && operator !== 'MATCH') return;

      const value = getUnquotedLiteral(fn.args[1]);
      if (value === null) return;
      if (operator === 'MATCH' && matchOptionsForceAndOperator(fn.args[2])) return;
      if (!/\s/.test(value.trim())) return;

      issues.push({ field: getColumnName(fn.args[0]), value, operator });
    },
  });
  return issues;
}

/** A full-text predicate whose field argument is an expression (a cast, a function call), not a mapped column. */
export interface NonColumnFullTextArgument {
  operator: FullTextOperator;
  field: string;
}

/**
 * Finds `:` / `MATCH` / `MATCH_PHRASE` calls whose field argument is anything other than a plain
 * column, typically a `field::keyword` cast. Elasticsearch pushes full-text functions down to the
 * index, so it rejects them with `not a field from an index mapping`.
 *
 * The check is static because the validation query can run against fewer backing indices than the
 * real one, so the union-type error may never surface there. It only sees the argument as written:
 * a cast assigned by `EVAL` and referenced as a plain column afterwards is not detected.
 * Returns an empty list when the query does not parse; the live validation reports that.
 */
export function findNonColumnFullTextArguments(esql: string): NonColumnFullTextArgument[] {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return [];

  const issues: NonColumnFullTextArgument[] = [];
  walk(root, {
    visitFunction: (fn) => {
      const operator = getFullTextOperator(fn);
      const [field] = fn.args;
      if (!operator || !field || isColumnNode(field)) {
        return;
      }

      issues.push({ operator, field: getColumnName(field) });
    },
  });
  return issues;
}

/** Rejection message for {@link findNonColumnFullTextArguments} results, written for the LLM that must repair the query. */
export function renderNonColumnFullTextArgumentError(issues: NonColumnFullTextArgument[]): string {
  const rendered = issues
    .map((issue) =>
      issue.operator === ':' ? `${issue.field} : ...` : `${issue.operator}(${issue.field}, ...)`
    )
    .join(', ');
  return (
    `Full-text predicate(s) need a plain mapped field, not a cast or expression: ${rendered}. ` +
    `Elasticsearch rejects them with "not a field from an index mapping". If the field is not ` +
    `union-typed, reference the bare field name. If dataset_analysis says the field needs a cast, ` +
    `a full-text predicate cannot be used on it: compare the cast field with LIKE or ==, using ` +
    `the recommended cast and not necessarily keyword, e.g. field::<recommended cast> LIKE ` +
    `"*a phrase*". LIKE is case-sensitive, so match the casing in the sample values or lower both ` +
    `sides with TO_LOWER, and escape any * ? or \\ in the phrase.`
  );
}

/**
 * Every column identifier in the query (field references, output aliases, and `*`),
 * de-duplicated; empty when it does not parse.
 */
export function extractReferencedColumns(esql: string): string[] {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return [];

  const names = new Set<string>();
  walk(root, { visitColumn: (node) => names.add(node.name) });
  return [...names];
}

/** Shared rejection message for {@link findOverBroadMatchPredicates} results, so callers stay identical. */
export function renderOverBroadMatchError(predicates: OverBroadMatchPredicate[]): string {
  const rendered = predicates
    .map((p) =>
      p.operator === ':' ? `${p.field} : "${p.value}"` : `MATCH(${p.field}, "${p.value}")`
    )
    .join(', ');
  return (
    `Full-text predicate(s) match ANY word rather than the whole value - a multi-word ":" or ` +
    `MATCH value is ORed term-by-term, which is far too broad: ${rendered}. Replace each with ` +
    `MATCH_PHRASE(field, "a b") for an exact phrase, or MATCH(field, "a b", {"operator": "AND"}) ` +
    `to require all terms in any order; both match exactly on keyword fields.`
  );
}

type ByArg = ESQLCommand['args'][number];

function findStatsByArgs(esql: string): ByArg[] | null {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return null;

  const statsCmd = root.commands.find(
    (cmd): cmd is ESQLCommand => 'name' in cmd && cmd.name === 'stats'
  );
  if (!statsCmd) return null;

  const byOption = statsCmd.args.find(
    (arg) =>
      !Array.isArray(arg) &&
      'type' in arg &&
      arg.type === 'option' &&
      'name' in arg &&
      arg.name === 'by'
  );
  if (!byOption || Array.isArray(byOption) || !('args' in byOption)) return null;

  return (byOption as { args: ESQLCommand['args'] }).args;
}

function getAssignmentLhsName(arg: ByArg): string | null {
  if (Array.isArray(arg) || !('type' in arg)) return null;
  if (arg.type === 'column' && 'name' in arg) return arg.name as string;
  if (arg.type === 'function' && 'name' in arg && arg.name === '=') {
    const lhs = (arg as { args: ESQLCommand['args'] }).args[0];
    if (lhs && !Array.isArray(lhs) && 'type' in lhs && lhs.type === 'column' && 'name' in lhs) {
      return lhs.name as string;
    }
  }
  return null;
}

function getAssignmentRhsFnName(arg: ByArg): string | null {
  if (Array.isArray(arg) || !('type' in arg)) return null;
  if (arg.type !== 'function' || !('name' in arg) || arg.name !== '=') return null;
  const rawRhs = (arg as { args: ESQLCommand['args'] }).args[1];
  // The AST wraps some RHS expressions in a single-element array
  const rhs = Array.isArray(rawRhs) ? rawRhs[0] : rawRhs;
  if (rhs && !Array.isArray(rhs) && 'type' in rhs && rhs.type === 'function' && 'name' in rhs) {
    return (rhs.name as string).toLowerCase();
  }
  return null;
}

/**
 * Extracts the output column names from the STATS command's BY clause.
 * Used to identify group-by dimensions for preview multi-group detection
 * and potential future alert identity hashing.
 *
 * Returns column names in sorted order for deterministic comparison.
 * Returns an empty array when no STATS or BY clause is found, or on parse failure.
 */
export function extractStatsGroupColumns(esql: string): string[] {
  const byArgs = findStatsByArgs(esql);
  if (!byArgs) return [];

  const names: string[] = [];
  for (const arg of byArgs) {
    const name = getAssignmentLhsName(arg);
    if (name) names.push(name);
  }
  return names.sort();
}

/**
 * Extracts the output column name for the temporal BUCKET/TBUCKET call
 * in the STATS command's BY clause.
 *
 * Returns `null` when no bucket call is found or the query fails to parse.
 */
export function extractBucketColumnName(esql: string): string | null {
  const byArgs = findStatsByArgs(esql);
  if (!byArgs) return null;

  for (const arg of byArgs) {
    const fnName = getAssignmentRhsFnName(arg);
    if (fnName === 'bucket' || fnName === 'tbucket') {
      return getAssignmentLhsName(arg);
    }
  }
  return null;
}

const ONE_SECOND_IN_MS = 1_000;
const ONE_MINUTE_IN_MS = 60 * ONE_SECOND_IN_MS;
const ONE_HOUR_IN_MS = 60 * ONE_MINUTE_IN_MS;
const ONE_DAY_IN_MS = 24 * ONE_HOUR_IN_MS;

export const MS_PER_UNIT: Record<string, number> = {
  s: ONE_SECOND_IN_MS,
  second: ONE_SECOND_IN_MS,
  seconds: ONE_SECOND_IN_MS,
  m: ONE_MINUTE_IN_MS,
  minute: ONE_MINUTE_IN_MS,
  minutes: ONE_MINUTE_IN_MS,
  h: ONE_HOUR_IN_MS,
  hour: ONE_HOUR_IN_MS,
  hours: ONE_HOUR_IN_MS,
  d: ONE_DAY_IN_MS,
  day: ONE_DAY_IN_MS,
  days: ONE_DAY_IN_MS,
};

/**
 * Extracts the source field passed as the first argument to BUCKET/TBUCKET
 * (e.g. `@timestamp` in `BUCKET(@timestamp, 5 minutes)`).
 *
 * Returns `null` when no temporal bucketing is found or the query fails to parse.
 */
export function extractBucketTargetField(esql: string): string | null {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return null;

  const bucketFn = findBucketFunction(root.commands);
  if (!bucketFn) return null;

  const targetArg = bucketFn.args[0];
  if (!targetArg || Array.isArray(targetArg)) return null;

  if ('type' in targetArg && targetArg.type === 'column' && 'name' in targetArg) {
    return (targetArg as { name: string }).name;
  }
  return null;
}

/**
 * Extracts the temporal bucket interval from a STATS query's
 * `BUCKET(@timestamp, N unit)` or `TBUCKET(@timestamp, N unit)` call
 * and returns the interval in milliseconds.
 *
 * Returns `null` when no temporal bucketing is found.
 */
export function extractBucketIntervalMs(esql: string): number | null {
  const { root, parsed } = tryParseEsql(esql);
  if (!parsed) return null;

  const info = extractTimeBucketInfo(root.commands);
  if (!info) return null;

  const msPerUnit = MS_PER_UNIT[info.unit];
  if (!msPerUnit) return null;

  return info.value * msPerUnit;
}

/**
 * Rewrites the index sources in the FROM clause of an ES|QL query.
 * Each index source name is passed through `transform`; if the
 * returned value differs the source is replaced. Returns the original
 * string unchanged when there is no FROM clause or no source was
 * modified.
 */
export function rewriteFromSources(esql: string, transform: (index: string) => string): string {
  const { root, fromCmd } = parseFromCommand(esql);
  if (!fromCmd) return esql;

  let modified = false;
  const updatedArgs = fromCmd.args.map((arg) => {
    if (isIndexSource(arg)) {
      const newIndex = transform(arg.name);
      if (newIndex !== arg.name) {
        modified = true;
        return Builder.expression.source.index(newIndex);
      }
    }
    return arg;
  });

  if (!modified) return esql;

  return printWithUpdatedFrom(root, fromCmd, updatedArgs);
}
