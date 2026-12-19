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
  isIpValue,
  isVersionValue,
  parseDateValue,
  parseIntegerValue,
  toIpRange,
  toLikePattern,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type { DateColumnType } from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type {
  EndStageColumnType,
  EndStageFunction,
  EndStageItem,
  EntryFunctionUsage,
  OutputColumns,
  SkipReason,
} from './types';
import { END_STAGE_FUNCTIONS, SkipReasonCode, isEndStageColumnType } from './types';

type Entry = EntriesArray[number];
/** The reasons that an item or an entry cannot be written, one for each problem that was found. */
interface SkipResult {
  skipReasons: SkipReason[];
}
type Compiled = { clause: string; terms: number; usages: EntryFunctionUsage[] } | SkipResult;
/** `predicate` is true for the rows the entry matches. `excluded` entries (is not, does not exist, ...) negate it. */
type CompiledEntry =
  | { predicate: string; terms: number; negated?: boolean; functions: EndStageFunction[] }
  | SkipResult;

/** The result for an entry or an item that cannot be written, with the reason of each problem found. */
const toSkipResult = (...skipReasons: SkipReason[]): SkipResult => ({ skipReasons });

type IntegerColumnType = Extract<EndStageColumnType, 'integer' | 'long' | 'unsigned_long'>;

const DATE_TYPES: ReadonlySet<EndStageColumnType> = new Set<EndStageColumnType>([
  'date',
  'date_nanos',
]);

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

const toIntegerLiteral = (value: string, type: IntegerColumnType): string | undefined => {
  const parsed = parseIntegerValue(value, type);
  return parsed === undefined ? undefined : `${INTEGER_CONVERSIONS[type]}("${parsed.toString()}")`;
};

/** A literal for the column type, or `undefined` when the value does not parse as that type (a failed cast would become `null` and exclude every row). */
const toLiteral = (value: string, type: EndStageColumnType): string | undefined => {
  switch (type) {
    case 'keyword':
    case 'text':
      return `"${escapeEsqlString(value)}"`;
    case 'boolean':
      return isBooleanValue(value) ? value : undefined;
    case 'integer':
    case 'long':
    case 'unsigned_long':
      return toIntegerLiteral(value, type);
    case 'ip':
      return isIpValue(value) ? `TO_IP("${value}")` : undefined;
    case 'version':
      return isVersionValue(value) ? `TO_VERSION("${value}")` : undefined;
    default:
      return undefined;
  }
};

/** The conversion that gives a list of strings the type of the column, since the list literal does not accept casts. */
const LIST_CONVERSIONS: Readonly<Partial<Record<EndStageColumnType, string>>> = {
  ...INTEGER_CONVERSIONS,
  ip: 'TO_IP',
  version: 'TO_VERSION',
};

/** The value as an element of a list: a string for the types that are converted, the literal for the others. */
const toListElement = (literal: string, type: EndStageColumnType): string => {
  if (type === 'keyword' || type === 'text' || type === 'boolean') {
    return literal;
  }
  const bare = literal.replace(/^TO_\w+\((.*)\)$/, '$1');
  return bare.startsWith('"') ? bare : `"${bare}"`;
};

const toListExpression = (elements: readonly string[], type: EndStageColumnType): string => {
  const list = `[${elements.join(', ')}]`;
  const conversion = LIST_CONVERSIONS[type];
  return conversion == null ? list : `${conversion}(${list})`;
};

const DATE_CONVERSIONS = { date: 'TO_DATETIME', date_nanos: 'TO_DATE_NANOS' } as const;

/** The predicate that matches a date value the way the DSL does, rounded to the unit that the value writes. */
const toDatePredicate = (
  column: string,
  value: string,
  type: EndStageColumnType
): { predicate: string; function: EndStageFunction } | SkipReason => {
  const parsed = parseDateValue(value, type as DateColumnType);
  if (parsed === undefined) {
    return {
      code: SkipReasonCode.ValueNotSupported,
      explanation: `value "${value}" cannot be written for a column of type ${type} because it is not in a supported format`,
    };
  }
  const { lowerMs, unitMs, fraction, hasOffset } = parsed;
  const toDate = DATE_CONVERSIONS[type as DateColumnType];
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

const MAX_VALUE_IN_REASON = 100;

/** A value as it is shown in a message, cut when it is long, because a wildcard value can be very long. */
const truncateValue = (value: string): string =>
  value.length > MAX_VALUE_IN_REASON ? `${value.slice(0, MAX_VALUE_IN_REASON)}...` : value;

/** The value cannot be written for the column. The rule fails, because an item that is not applied lets alerts through. */
const toInvalidValueReason = (
  value: string,
  type: EndStageColumnType,
  field: string
): SkipReason => ({
  code: SkipReasonCode.ValueNotSupported,
  explanation: `value "${truncateValue(
    value
  )}" cannot be written for a column of type ${type} at the end of the query`,
  fields: [field],
});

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

const compileEntry = (entry: Entry, outputColumns: OutputColumns): CompiledEntry => {
  if (!isSupportedEntry(entry)) {
    return toSkipResult({
      code: SkipReasonCode.EntryTypeNotSupported,
      explanation: `entries of type "${entry.type}" are not supported at the end of the query`,
      fields: [entry.field],
    });
  }
  // The value is written for the type that the query outputs for the column. The columns that the query does not output (and the ones that
  // are `null`) are resolved before this. A type that is not supported here fails the rule.
  const columnType = outputColumns.get(entry.field);
  if (columnType === undefined || !isEndStageColumnType(columnType)) {
    return toSkipResult({
      code: SkipReasonCode.ColumnTypeNotSupported,
      explanation: `the column "${entry.field}" is output with the type "${
        columnType ?? 'unknown'
      }", which is not supported at the end of the query`,
      fields: [entry.field],
    });
  }
  const column = quoteColumn(entry.field);

  if (entry.type === ListOperatorTypeEnum.EXISTS) {
    return {
      predicate: `${column} IS NOT NULL`,
      terms: 1,
      negated: isExcluded(entry),
      functions: [],
    };
  }

  if (entry.type === ListOperatorTypeEnum.WILDCARD) {
    if (columnType !== 'keyword' && columnType !== 'text') {
      return toSkipResult({
        code: SkipReasonCode.OperatorNotSupportedOnType,
        explanation: `"matches" with value "${entry.value}" is not supported on a ${columnType} column`,
        fields: [entry.field],
      });
    }
    const pattern = toLikePattern(entry.value);
    if (pattern == null) {
      return toSkipResult(toInvalidValueReason(entry.value, columnType, entry.field));
    }
    return {
      predicate: `MV_LIKE(${column}, "${escapeEsqlString(pattern)}")`,
      terms: 1,
      negated: isExcluded(entry),
      functions: ['MV_LIKE'],
    };
  }

  if (columnType === 'double') {
    return toSkipResult({
      code: SkipReasonCode.OperatorNotSupportedOnType,
      explanation: `"${
        entry.type === ListOperatorTypeEnum.MATCH ? 'is' : 'is one of'
      }" is not supported on a double column: ES|QL reports float and half_float fields as double with the precision of the original type, so an equality can miss the value`,
      fields: [entry.field],
    });
  }

  const isList = entry.type === ListOperatorTypeEnum.MATCH_ANY;
  const values = entry.type === ListOperatorTypeEnum.MATCH_ANY ? entry.value : [entry.value];
  if (values.length === 0) {
    return toSkipResult({
      code: SkipReasonCode.EntryHasNoValues,
      explanation: 'an "is one of" entry must have at least one value',
      fields: [entry.field],
    });
  }
  const compileValue = (
    value: string
  ): { predicate: string; function: EndStageFunction } | { listElement: string } | SkipReason => {
    if (columnType === 'ip' && value.includes('/')) {
      const range = toIpRange(value);
      if (range == null) {
        return toInvalidValueReason(value, columnType, entry.field);
      }
      return {
        predicate: `MV_IN_RANGE(${column}, TO_IP("${range.first}"), TO_IP("${range.last}"))`,
        function: 'MV_IN_RANGE',
      };
    }
    if (DATE_TYPES.has(columnType)) {
      const date = toDatePredicate(column, value, columnType);
      return 'explanation' in date ? { ...date, fields: [entry.field] } : date;
    }
    const literal = toLiteral(value, columnType);
    if (literal == null) {
      return toInvalidValueReason(value, columnType, entry.field);
    }
    return isList
      ? { listElement: toListElement(literal, columnType) }
      : { predicate: `MV_CONTAINS(${column}, ${literal})`, function: 'MV_CONTAINS' };
  };

  const predicates: string[] = [];
  const functions = new Set<EndStageFunction>();
  const listElements: string[] = [];
  const invalidValues: SkipReason[] = [];
  for (const value of values) {
    const compiled = compileValue(value);
    if ('explanation' in compiled) {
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
    return toSkipResult(...invalidValues);
  }
  // One call tests the whole list, so the values of an "is one of" add one level to the expression, not one each.
  if (listElements.length > 0) {
    predicates.unshift(`MV_INTERSECTS(${column}, ${toListExpression(listElements, columnType)})`);
    functions.add('MV_INTERSECTS');
  }
  return {
    predicate: predicates.join(' OR '),
    terms: predicates.length,
    negated: isExcluded(entry),
    functions: END_STAGE_FUNCTIONS.filter((fn) => functions.has(fn)),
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
      explanation: `the exception item is restricted to the operating systems ${item.os_types.join(
        ', '
      )} (os_types), which only the DSL filter applies`,
      fields: [...new Set(item.entries.map(({ field }) => field))],
    });
  }
  const entries: Array<{ predicate: string; terms: number; negated?: boolean }> = [];
  const usages: EntryFunctionUsage[] = [];
  const skipReasons: SkipReason[] = [];
  for (const entry of item.entries) {
    const compiled = compileEntry(entry, outputColumns);
    if ('skipReasons' in compiled) {
      skipReasons.push(...compiled.skipReasons);
    } else {
      entries.push(compiled);
      if (isSupportedEntry(entry)) {
        usages.push(
          ...compiled.functions.map((fn) => ({
            function: fn,
            field: entry.field,
            entryType: entry.type,
            excluded: isExcluded(entry),
          }))
        );
      }
    }
  }
  if (skipReasons.length > 0) {
    return toSkipResult(...skipReasons);
  }
  if (entries.length === 0) {
    return toSkipResult({
      code: SkipReasonCode.ItemHasNoEntries,
      explanation: 'the exception item has no entries',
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

/**
 * Writes the items as `WHERE` stages on new lines, or reports the limit that they reach. The items keep their order, and an item
 * goes to the current stage while the left parentheses of the stage stay within the limit of Elasticsearch, and to a new stage after that.
 */
export const toEndStageQuerySuffix = (
  items: readonly EndStageItem[],
  queryLength: number = 0
): { suffix: string } | { limit: EndStageLimit } => {
  if (items.length === 0) {
    return { suffix: '' };
  }

  const comparisons = items.reduce((sum, { terms }) => sum + terms, 0);
  if (comparisons > MAX_COMPARISONS) {
    const largest = [...items]
      .sort((a, b) => b.terms - a.terms)
      .slice(0, LARGEST_ITEMS_IN_REASON)
      .map((endStageItem) => `${describeItem(endStageItem)} has ${endStageItem.terms}`)
      .join(', ');
    return {
      limit: {
        limit: 'comparisons',
        reason: `the exceptions on the columns of the query need ${comparisons} comparisons, and at most ${MAX_COMPARISONS} are allowed (a comparison is one test on a column: an entry, or one CIDR value or date of an "is one of" entry). The exception items with the most comparisons are: ${largest}`,
      },
    };
  }

  let length = queryLength + PAGE_SIZE_LENGTH;
  for (const endStageItem of items) {
    length += endStageItem.clause.length + STAGE_OVERHEAD;
    if (length > MAX_QUERY_LENGTH) {
      return {
        limit: {
          limit: 'query_length',
          reason: `the query would be longer than ${MAX_QUERY_LENGTH} characters when ${describeItem(
            endStageItem
          )} is added`,
        },
      };
    }
  }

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
    const withItem = stageParentheses + parentheses;
    const wrapped = stage.length > 0 ? withItem + stage.length + 1 : withItem;
    if (stage.length > 0 && wrapped > MAX_STAGE_LEFT_PARENTHESES) {
      stages.push(stage);
      stage = [];
      stageParentheses = 0;
    }
    stage.push(endStageItem);
    stageParentheses += parentheses;
  }
  stages.push(stage);

  const suffix = stages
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
