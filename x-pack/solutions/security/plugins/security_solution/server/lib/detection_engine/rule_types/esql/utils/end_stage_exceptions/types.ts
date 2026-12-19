/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Entry,
  ExceptionListItemSchema,
  ListOperatorTypeEnum,
} from '@kbn/securitysolution-io-ts-list-types';
import {
  ESQL_OUTPUT_COLUMN_TYPES,
  isEsqlOutputColumnType,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';
import type { EsqlOutputColumnType } from '@kbn/securitysolution-exceptions-common/rule_result_fields';

/** The ES|QL column types on which an exception can be tested at the end of the query. */
export const END_STAGE_COLUMN_TYPES = ESQL_OUTPUT_COLUMN_TYPES;

export type EndStageColumnType = EsqlOutputColumnType;

export const isEndStageColumnType = (type: string): type is EndStageColumnType =>
  isEsqlOutputColumnType(type);

/** The ES|QL type of a column: one that can be tested at the end of the query, or any other (`geo_point`, `unsupported`, ...). */
export type OutputColumnType = EndStageColumnType | (string & Record<never, never>);

/** Column name to its ES|QL type, for the output of the rule query. */
export type OutputColumns = ReadonlyMap<string, OutputColumnType>;

/** The ES|QL functions that the clauses of the exceptions call, in the order that the warnings list them. Each one exists from a different Elasticsearch version. */
export const END_STAGE_FUNCTIONS = [
  'MV_CONTAINS',
  'MV_INTERSECTS',
  'MV_LIKE',
  'MV_IN_RANGE',
] as const;

export type EndStageFunction = (typeof END_STAGE_FUNCTIONS)[number];

/** An entry of an item and one function that its clause calls. */
export interface EntryFunctionUsage {
  function: EndStageFunction;
  field: string;
  entryType: ListOperatorTypeEnum;
  /** The entry has an exclusive operator (is not, is not one of, does not match). */
  excluded: boolean;
}

/** A function that the clause of an exception calls, with the exception item and the entry that need it. */
export interface ExceptionFunctionUsage extends EntryFunctionUsage {
  itemName: string;
  itemId: string;
  listId: string;
}

export interface EndStageItem {
  item: ExceptionListItemSchema;
  /** Expression that keeps the rows the item does not exclude, which goes in a `WHERE` stage. */
  clause: string;
  /** The comparisons in the clause. */
  terms: number;
  /** The functions that the clause calls, for each entry that needs one. */
  usages: EntryFunctionUsage[];
  /** Every entry of the item is an exclusive entry on a column that the query does not output, and the clause is `false`: the item excludes every row. */
  excludesEveryRow?: boolean;
  /** The exclusive entries on columns that the query does not output, which are left out of the clause because they are true for every row. */
  leftOutEntries?: Entry[];
}

/** Stable codes for the items that are not applied, so that a UI can group and translate them. */
export enum SkipReasonCode {
  /** An entry with an inclusive operator on a column that the query does not output, which no row matches. The item never matches. */
  ItemNeverMatches = 'item_never_matches',
  EntryTypeNotSupported = 'entry_type_not_supported',
  ColumnTypeNotSupported = 'column_type_not_supported',
  OperatorNotSupportedOnType = 'operator_not_supported_on_type',
  OsTypesNotSupported = 'os_types_not_supported',
  ValueNotSupported = 'value_not_supported',
  EntryHasNoValues = 'entry_has_no_values',
  ItemHasNoEntries = 'item_has_no_entries',
}

/**
 * Skip reasons that mean that an item cannot be written for the columns that the query outputs: a value that cannot be cast to the type of
 * the column, an operator that the type does not support, a column of a type that is not supported, or an item without entries. They fail
 * the rule because an item that is not applied lets alerts through. An item that never matches is not here: it excludes nothing, so
 * skipping it changes nothing, and the rule only warns.
 */
export const INVALID_ITEM_CODES: ReadonlySet<SkipReasonCode> = new Set([
  SkipReasonCode.ValueNotSupported,
  SkipReasonCode.ColumnTypeNotSupported,
  SkipReasonCode.OperatorNotSupportedOnType,
  SkipReasonCode.ItemHasNoEntries,
]);

export interface SkipReason {
  code: SkipReasonCode;
  /** Human readable explanation, in English. */
  explanation: string;
  /** The fields of the item that cause the skip reason, when they are known. */
  fields?: string[];
}

export interface SkippedItem extends SkipReason {
  item: ExceptionListItemSchema;
}

export interface ResolveEndStageItemsResult {
  /** Items that are applied at the end of the query. */
  endStageItems: EndStageItem[];
  /** Items that are applied nowhere. */
  skippedItems: SkippedItem[];
}
