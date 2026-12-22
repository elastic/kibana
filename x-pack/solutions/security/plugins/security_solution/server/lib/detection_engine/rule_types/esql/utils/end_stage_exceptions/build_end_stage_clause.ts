/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EntriesArray,
  ExceptionListItemSchema,
  EntryExists,
  EntryMatch,
  EntryMatchAny,
  EntryMatchWildcard,
} from '@kbn/securitysolution-io-ts-list-types';
import { ListOperatorEnum, ListOperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';

import {
  isBooleanValue,
  isEsqlOutputColumnType,
  isIpValue,
  isVersionValue,
  parseDateValue,
  parseIntegerValue,
  toIpRange,
  toLikePattern,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type {
  DateColumnType,
  EsqlOutputColumnType,
  IntegerColumnType,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import { quoteValue } from '../../../utils/describe_exception_items';
import type {
  EndStageFunction,
  EndStageItem,
  EntryFunctionUsage,
  OutputColumns,
  SkipReason,
} from './types';
import { END_STAGE_FUNCTIONS, SkipReasonCode } from './types';

type Entry = EntriesArray[number];
/** The reasons that an item or an entry cannot be written, one for each problem that was found. */
interface SkipResult {
  skipReasons: SkipReason[];
}
type Compiled = { clause: string; terms: number; usages: EntryFunctionUsage[] } | SkipResult;
/** What an entry writes, before it knows whether it is negated. */
interface CompiledPredicate {
  predicate: string;
  terms: number;
  functions: EndStageFunction[];
}
/** `predicate` is true for the rows the entry matches. `excluded` entries (is not, does not exist, ...) negate it. */
interface CompiledEntryPredicate {
  predicate: string;
  terms: number;
  negated: boolean;
  usages: EntryFunctionUsage[];
}
type CompiledEntry = CompiledEntryPredicate | SkipResult;

/** The result for an entry or an item that cannot be written, with the reason of each problem found. */
const toSkipResult = (...skipReasons: SkipReason[]): SkipResult => ({ skipReasons });

const isDateColumnType = (type: EsqlOutputColumnType): type is DateColumnType =>
  type === 'date' || type === 'date_nanos';

const SAFE_SEGMENT = /^[@a-zA-Z_][a-zA-Z0-9_]*$/;
/** Words that ES|QL does not accept as an unquoted column name, or reads as a literal. */
const RESERVED_WORDS: ReadonlySet<string> = new Set([
  'and',
  'asc',
  'by',
  'desc',
  'false',
  'first',
  'in',
  'is',
  'last',
  'like',
  'not',
  'null',
  'nulls',
  'on',
  'or',
  'rlike',
  'true',
  'where',
  'with',
]);

/** The ES|QL lexer needs a character after the `_` or the `@` that starts an unquoted name, so a segment that is only one of them is quoted. */
const LONE_PREFIX_SEGMENTS: ReadonlySet<string> = new Set(['_', '@']);

const STRING_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
};

const escapeEsqlString = (value: string): string =>
  value.replace(/[\\"\n\r\t]/g, (char) => STRING_ESCAPES[char] ?? char);

const isPlainSegment = (segment: string): boolean =>
  SAFE_SEGMENT.test(segment) &&
  !LONE_PREFIX_SEGMENTS.has(segment) &&
  !RESERVED_WORDS.has(segment.toLowerCase());

/**
 * Quotes the whole column name when any of its dotted segments is not a plain identifier, is a reserved word, is a lone `_` or `@`, or is
 * empty. Otherwise the name is written as it is. A quoted name is the same column as the dotted name.
 */
export const quoteColumn = (column: string): string =>
  column.split('.').every(isPlainSegment) ? column : `\`${column.replace(/`/g, '``')}\``;

/** The conversion function of each integer type. A number is written as the conversion of its string, the same form that a list uses. */
const INTEGER_CONVERSIONS: Readonly<Record<IntegerColumnType, string>> = {
  integer: 'TO_INTEGER',
  long: 'TO_LONG',
  unsigned_long: 'TO_UNSIGNED_LONG',
};

/** A value written for the type of the column, as a literal and as an element of a list, which does not accept conversions. */
interface TypedValue {
  literal: string;
  listElement: string;
}

/** `undefined` when the value does not parse as the type (a failed cast would become `null` and exclude every row). */
const toTypedValue = (value: string, type: EsqlOutputColumnType): TypedValue | undefined => {
  switch (type) {
    case 'keyword':
    case 'text': {
      const literal = `"${escapeEsqlString(value)}"`;
      return { literal, listElement: literal };
    }
    case 'boolean':
      return isBooleanValue(value) ? { literal: value, listElement: value } : undefined;
    case 'integer':
    case 'long':
    case 'unsigned_long': {
      const parsed = parseIntegerValue(value, type);
      if (parsed === undefined) {
        return undefined;
      }
      const listElement = `"${parsed.toString()}"`;
      return { literal: `${INTEGER_CONVERSIONS[type]}(${listElement})`, listElement };
    }
    case 'ip':
      return isIpValue(value)
        ? { literal: `TO_IP("${value}")`, listElement: `"${value}"` }
        : undefined;
    case 'version':
      return isVersionValue(value)
        ? { literal: `TO_VERSION("${value}")`, listElement: `"${value}"` }
        : undefined;
    default:
      return undefined;
  }
};

/** The conversion that gives a list of strings the type of the column. */
const LIST_CONVERSIONS: Readonly<Partial<Record<EsqlOutputColumnType, string>>> = {
  ...INTEGER_CONVERSIONS,
  ip: 'TO_IP',
  version: 'TO_VERSION',
};

const toListExpression = (elements: readonly string[], type: EsqlOutputColumnType): string => {
  const list = `[${elements.join(', ')}]`;
  const conversion = LIST_CONVERSIONS[type];
  return conversion == null ? list : `${conversion}(${list})`;
};

const DATE_CONVERSIONS = { date: 'TO_DATETIME', date_nanos: 'TO_DATE_NANOS' } as const;

/** The predicate that matches a date value the way the DSL does, rounded to the unit that the value writes. */
const toDatePredicate = (
  column: string,
  value: string,
  type: DateColumnType
): { predicate: string; function: EndStageFunction } | InvalidValue => {
  const parsed = parseDateValue(value, type);
  if (parsed === undefined) {
    return { invalidValue: value, isDate: true };
  }
  const { lowerMs, unitMs, fraction, hasOffset } = parsed;
  const toDate = DATE_CONVERSIONS[type];
  if (fraction != null) {
    // A value with an offset is written in UTC, which is the instant that the DSL compares.
    const instant = hasOffset
      ? `${new Date(lowerMs).toISOString().slice(0, 19)}.${fraction}Z`
      : value;
    return {
      predicate: `MV_CONTAINS(${column}, ${toDate}("${instant}"))`,
      function: 'MV_CONTAINS',
    };
  }
  const lower = new Date(lowerMs).toISOString();
  const lastInstant = new Date(lowerMs + unitMs - 1).toISOString();
  // MV_IN_RANGE includes both bounds, so the upper bound is the last instant of the unit. It returns false, never null, for a missing value.
  const upper = type === 'date_nanos' ? lastInstant.replace('Z', '999999Z') : lastInstant;
  return {
    predicate: `MV_IN_RANGE(${column}, ${toDate}("${lower}"), ${toDate}("${upper}"))`,
    function: 'MV_IN_RANGE',
  };
};

/** A value that cannot be written for the type of its column. The rule fails, because an item that is not applied lets alerts through. */
interface InvalidValue {
  invalidValue: string;
  /** The column is a date column, and the value is not a date in a supported format. */
  isDate: boolean;
}

const MAX_INVALID_VALUES_IN_REASON = 3;
const DATE_FORMAT_HINT = 'Use a format such as 2026-09-30 or 2026-09-30T14:05:09Z.';

/** The reason for the values of an entry that cannot be written for the type of its column, all in one sentence. */
const toInvalidValuesReason = (
  entry: Entry,
  type: EsqlOutputColumnType,
  invalidValues: readonly InvalidValue[]
): SkipReason => {
  const isDate = isDateColumnType(type);
  const shown = invalidValues
    .slice(0, MAX_INVALID_VALUES_IN_REASON)
    .map(({ invalidValue }) => quoteValue(invalidValue));
  const others = invalidValues.length - shown.length;
  const names = others > 0 ? [...shown, `${others} more`] : shown;
  const isPlural = names.length > 1;
  const subject = isPlural
    ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    : names[0];
  const problem = isDate
    ? `${isPlural ? 'are not dates' : 'is not a date'} in a supported format. ${DATE_FORMAT_HINT}`
    : `${isPlural ? 'are not valid' : 'is not a valid'} ${type} ${isPlural ? 'values' : 'value'}.`;
  return {
    code: SkipReasonCode.ValueNotSupported,
    explanation: `the column is ${type}. ${subject} ${problem}`,
    entry,
  };
};

export const isExcluded = (entry: Entry): boolean =>
  'operator' in entry && entry.operator === ListOperatorEnum.EXCLUDED;

type SupportedEntry = EntryMatch | EntryMatchAny | EntryMatchWildcard | EntryExists;

/** The entry types that can be tested at the end of the query. */
const SUPPORTED_ENTRY_TYPES: ReadonlySet<string> = new Set([
  ListOperatorTypeEnum.MATCH,
  ListOperatorTypeEnum.MATCH_ANY,
  ListOperatorTypeEnum.WILDCARD,
  ListOperatorTypeEnum.EXISTS,
]);

export const isSupportedEntry = (entry: Entry): entry is SupportedEntry =>
  SUPPORTED_ENTRY_TYPES.has(entry.type);

interface ValueContext {
  column: string;
  columnType: EsqlOutputColumnType;
  isList: boolean;
}

type CompiledValue =
  | { predicate: string; function: EndStageFunction }
  | { listElement: string }
  | InvalidValue;

const compileValue = (
  value: string,
  { column, columnType, isList }: ValueContext
): CompiledValue => {
  if (columnType === 'ip' && value.includes('/')) {
    const range = toIpRange(value);
    if (range == null) {
      return { invalidValue: value, isDate: false };
    }
    return {
      predicate: `MV_IN_RANGE(${column}, TO_IP("${range.first}"), TO_IP("${range.last}"))`,
      function: 'MV_IN_RANGE',
    };
  }
  if (isDateColumnType(columnType)) {
    return toDatePredicate(column, value, columnType);
  }
  const typedValue = toTypedValue(value, columnType);
  if (typedValue == null) {
    return { invalidValue: value, isDate: false };
  }
  return isList
    ? { listElement: typedValue.listElement }
    : { predicate: `MV_CONTAINS(${column}, ${typedValue.literal})`, function: 'MV_CONTAINS' };
};

const compileWildcardEntry = (
  entry: EntryMatchWildcard,
  column: string,
  columnType: EsqlOutputColumnType
): CompiledPredicate | SkipResult => {
  if (columnType !== 'keyword' && columnType !== 'text') {
    return toSkipResult({
      code: SkipReasonCode.OperatorNotSupportedOnType,
      explanation: `the column is ${columnType}. "matches" and "does not match" work only on keyword and text columns.`,
      entry,
    });
  }
  const pattern = toLikePattern(entry.value);
  if (pattern == null) {
    return toSkipResult(
      toInvalidValuesReason(entry, columnType, [{ invalidValue: entry.value, isDate: false }])
    );
  }
  return {
    predicate: `MV_LIKE(${column}, "${escapeEsqlString(pattern)}")`,
    terms: 1,
    functions: ['MV_LIKE'],
  };
};

const compileValueEntry = (
  entry: EntryMatch | EntryMatchAny,
  column: string,
  columnType: EsqlOutputColumnType
): CompiledPredicate | SkipResult => {
  const isList = entry.type === ListOperatorTypeEnum.MATCH_ANY;
  if (columnType === 'double') {
    return toSkipResult({
      code: SkipReasonCode.OperatorNotSupportedOnType,
      explanation:
        'the column is double. Equality can miss a double value. Use "exists" or "does not exist" instead.',
      entry,
    });
  }

  const values = isList ? entry.value : [entry.value];
  if (values.length === 0) {
    return toSkipResult({
      code: SkipReasonCode.EntryHasNoValues,
      explanation: 'the condition has no values. Add at least one value.',
      entry,
    });
  }

  const predicates: string[] = [];
  const functions = new Set<EndStageFunction>();
  const listElements: string[] = [];
  const invalidValues: InvalidValue[] = [];
  for (const value of values) {
    const compiled = compileValue(value, { column, columnType, isList });
    if ('invalidValue' in compiled) {
      invalidValues.push(compiled);
    } else if ('listElement' in compiled) {
      listElements.push(compiled.listElement);
    } else {
      predicates.push(compiled.predicate);
      functions.add(compiled.function);
    }
  }
  // Every value that cannot be written is reported, not only the first.
  if (invalidValues.length > 0) {
    return toSkipResult(toInvalidValuesReason(entry, columnType, invalidValues));
  }
  // One call tests the whole list, so the values of an "is one of" add one level to the expression, not one each.
  if (listElements.length > 0) {
    predicates.unshift(`MV_INTERSECTS(${column}, ${toListExpression(listElements, columnType)})`);
    functions.add('MV_INTERSECTS');
  }
  return {
    predicate: predicates.join(' OR '),
    terms: predicates.length,
    functions: END_STAGE_FUNCTIONS.filter((fn) => functions.has(fn)),
  };
};

const compilePredicate = (
  entry: SupportedEntry,
  column: string,
  columnType: EsqlOutputColumnType
): CompiledPredicate | SkipResult => {
  switch (entry.type) {
    case ListOperatorTypeEnum.EXISTS:
      return { predicate: `${column} IS NOT NULL`, terms: 1, functions: [] };
    case ListOperatorTypeEnum.WILDCARD:
      return compileWildcardEntry(entry, column, columnType);
    default:
      return compileValueEntry(entry, column, columnType);
  }
};

/** Why an entry type that the exceptions API accepts cannot be tested at the end of the query, as a user reads it. */
const describeUnsupportedEntry = (entryType: string): string => {
  switch (entryType) {
    case ListOperatorTypeEnum.NESTED:
      return 'exceptions on computed columns do not support nested conditions.';
    case ListOperatorTypeEnum.LIST:
      return 'exceptions on computed columns do not support value lists.';
    default:
      return `exceptions on computed columns do not support conditions of type "${entryType}".`;
  }
};

const compileEntry = (entry: Entry, outputColumns: OutputColumns): CompiledEntry => {
  if (!isSupportedEntry(entry)) {
    return toSkipResult({
      code: SkipReasonCode.EntryTypeNotSupported,
      explanation: describeUnsupportedEntry(entry.type),
      entry,
    });
  }
  // The value is written for the type that the query outputs for the column. The columns that the query does not output (and the ones that
  // are `null`) are resolved before this. A type that is not supported here fails the rule.
  const columnType = outputColumns.get(entry.field);
  if (columnType === undefined || !isEsqlOutputColumnType(columnType)) {
    return toSkipResult({
      code: SkipReasonCode.ColumnTypeNotSupported,
      explanation:
        columnType === undefined
          ? 'the type of the column is unknown. Exceptions on computed columns do not support it.'
          : `the column is ${columnType}. Exceptions on computed columns do not support this type.`,
      entry,
    });
  }
  const column = quoteColumn(entry.field);

  const compiled = compilePredicate(entry, column, columnType);
  if ('skipReasons' in compiled) {
    return compiled;
  }

  const negated = isExcluded(entry);
  const { predicate, terms, functions } = compiled;
  return {
    predicate,
    terms,
    negated,
    usages: functions.map((fn) => ({ function: fn, entry })),
  };
};

/**
 * Compiles an exception item into the expression of a `WHERE` stage that keeps the rows the item does not exclude. Each entry
 * is written for the type that the query outputs for its column.
 */
export const compileEndStageItem = (
  item: ExceptionListItemSchema,
  outputColumns: OutputColumns
): Compiled => {
  if (item.os_types != null && item.os_types.length > 0) {
    return toSkipResult({
      code: SkipReasonCode.OsTypesNotSupported,
      explanation: `The item is limited to the operating systems ${item.os_types.join(
        ', '
      )} (os_types). Exceptions on computed columns do not support them.`,
    });
  }
  const entries: CompiledEntryPredicate[] = [];
  const usages: EntryFunctionUsage[] = [];
  const skipReasons: SkipReason[] = [];
  for (const entry of item.entries) {
    const compiled = compileEntry(entry, outputColumns);
    if ('skipReasons' in compiled) {
      skipReasons.push(...compiled.skipReasons);
    } else {
      entries.push(compiled);
      usages.push(...compiled.usages);
    }
  }
  if (skipReasons.length > 0) {
    return toSkipResult(...skipReasons);
  }
  if (entries.length === 0) {
    return toSkipResult({
      code: SkipReasonCode.ItemHasNoEntries,
      explanation: 'The item has no conditions. Add at least one condition.',
    });
  }
  const terms = entries.reduce((sum, entry) => sum + entry.terms, 0);
  if (entries.length === 1 && !entries[0].negated) {
    return { clause: `NOT (${entries[0].predicate})`, terms, usages };
  }
  const excluded = entries
    .map(({ predicate, negated }) => `(${negated ? `NOT (${predicate})` : predicate})`)
    .join(' AND ');
  return { clause: `NOT (${excluded})`, terms, usages };
};

/** The most comparisons in all the `WHERE` stages together, which keeps the clauses of the query under the limit of Elasticsearch (see the proposal). */
export const MAX_COMPARISONS = 200;

/**
 * Elasticsearch rejects a pipeline step with more than 500 left parentheses, function calls included. A pipe starts a new count, so each `WHERE`
 * stage has its own. From Elasticsearch 9.7 this is half of the cluster setting `esql.query.max_parentheses_count` (default 1000). The first
 * iteration requires the setting to be at its default or higher, and a rule fails with a message that says so when the cluster rejects a stage.
 * The cluster setting `esql.query.max_binary_operators_per_expression` (default 1000) is not modeled. Elasticsearch resets that count at every
 * comma, and each comparison but `exists` is a function call with commas, so only a run of `exists` entries chains operators: a stage of
 * `MAX_COMPARISONS` comparisons has about as many, far below the default.
 */
export const MAX_STAGE_LEFT_PARENTHESES = 500;

/** ES|QL rejects a statement of more than 1,000,000 characters (`ESQL statement is too large`). The rule query counts. */
export const MAX_QUERY_LENGTH = 1000000;

/** The room that the final query keeps for the page size that the executor adds (` | limit 10000`). */
const PAGE_SIZE_LENGTH = 32;

/** What an item adds to the query besides its clause: the ` | WHERE `, the parentheses and the `AND`. */
const STAGE_OVERHEAD = 16;

/** How many of the items with the most comparisons the message names. */
const LARGEST_ITEMS_IN_REASON = 3;

/** The limit that the exceptions reach, and why. */
export interface EndStageLimit {
  limit: 'comparisons' | 'query_length' | 'left_parentheses';
  reason: string;
}

const describeItem = ({ item }: EndStageItem): string =>
  `the exception item "${item.name}" (exception list "${item.list_id}", exception item "${item.item_id}")`;

/** Counts the left parentheses that Elasticsearch counts: the ones outside a quoted string and outside a quoted name. */
export const countLeftParentheses = (text: string): number => {
  let count = 0;
  let quote: '"' | '`' | undefined;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote === '"') {
      if (char === '\\') {
        i++;
      } else if (char === '"') {
        quote = undefined;
      }
    } else if (quote === '`') {
      if (char === '`') {
        quote = undefined;
      }
    } else if (char === '"' || char === '`') {
      quote = char;
    } else if (char === '(') {
      count++;
    }
  }
  return count;
};

const checkComparisonLimit = (items: readonly EndStageItem[]): EndStageLimit | undefined => {
  const comparisons = items.reduce((sum, { terms }) => sum + terms, 0);
  if (comparisons <= MAX_COMPARISONS) {
    return undefined;
  }
  const largest = [...items]
    .sort((a, b) => b.terms - a.terms)
    .slice(0, LARGEST_ITEMS_IN_REASON)
    .map((endStageItem) => `${describeItem(endStageItem)} has ${endStageItem.terms}`)
    .join(', ');
  return {
    limit: 'comparisons',
    reason: `the exceptions on the columns of the query need ${comparisons} comparisons, and at most ${MAX_COMPARISONS} are allowed (a comparison is one test on a column: an entry, or one CIDR value or date of an "is one of" entry). The exception items with the most comparisons are: ${largest}`,
  };
};

const checkQueryLength = (
  items: readonly EndStageItem[],
  queryLength: number
): EndStageLimit | undefined => {
  let length = queryLength + PAGE_SIZE_LENGTH;
  for (const endStageItem of items) {
    length += endStageItem.clause.length + STAGE_OVERHEAD;
    if (length > MAX_QUERY_LENGTH) {
      return {
        limit: 'query_length',
        reason: `the query would be longer than ${MAX_QUERY_LENGTH} characters when ${describeItem(
          endStageItem
        )} is added`,
      };
    }
  }
  return undefined;
};

/** The items keep their order. An item goes to the current stage while the left parentheses of the stage stay within the limit, and to a new stage after that. */
const packIntoStages = (
  items: readonly EndStageItem[]
): { stages: EndStageItem[][] } | { limit: EndStageLimit } => {
  const stages: EndStageItem[][] = [];
  let stage: EndStageItem[] = [];
  let stageParentheses = 0;
  for (const endStageItem of items) {
    const parentheses = countLeftParentheses(endStageItem.clause);
    if (parentheses > MAX_STAGE_LEFT_PARENTHESES) {
      return {
        limit: {
          limit: 'left_parentheses',
          reason: `${describeItem(
            endStageItem
          )} needs ${parentheses} left parentheses in one stage of the query, and at most ${MAX_STAGE_LEFT_PARENTHESES} are allowed (every parenthesis counts, function calls included)`,
        },
      };
    }
    // the items of a stage with more than one item are wrapped in parentheses, which count too
    const wrapped = stageParentheses + parentheses + stage.length + 1;
    if (stage.length > 0 && wrapped > MAX_STAGE_LEFT_PARENTHESES) {
      stages.push(stage);
      stage = [];
      stageParentheses = 0;
    }
    stage.push(endStageItem);
    stageParentheses += parentheses;
  }
  stages.push(stage);
  return { stages };
};

/** Writes the items as `WHERE` stages on new lines, or reports the limit that they reach. */
export const toEndStageQuerySuffix = (
  items: readonly EndStageItem[],
  queryLength: number = 0
): { suffix: string } | { limit: EndStageLimit } => {
  if (items.length === 0) {
    return { suffix: '' };
  }
  const limit = checkComparisonLimit(items) ?? checkQueryLength(items, queryLength);
  if (limit != null) {
    return { limit };
  }
  const packed = packIntoStages(items);
  if ('limit' in packed) {
    return packed;
  }
  const suffix = packed.stages
    .map(
      (stageItems) =>
        `\n| WHERE ${
          stageItems.length === 1
            ? stageItems[0].clause
            : stageItems.map(({ clause }) => `(${clause})`).join(' AND ')
        }`
    )
    .join('');
  return { suffix };
};
