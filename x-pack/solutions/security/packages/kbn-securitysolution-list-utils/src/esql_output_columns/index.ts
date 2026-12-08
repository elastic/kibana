/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import {
  ListOperatorEnum as OperatorEnum,
  ListOperatorTypeEnum as OperatorTypeEnum,
} from '@kbn/securitysolution-io-ts-list-types';
import { isEsqlOutputColumnEntryType } from '@kbn/securitysolution-exceptions-common/esql_output_columns';

import {
  doesNotExistOperator,
  doesNotMatchOperator,
  existsOperator,
  isNotOneOfOperator,
  isNotOperator,
  isOneOfOperator,
  isOperator,
  matchesOperator,
} from '../autocomplete_operators';
import type { BuilderEntry, EmptyEntry, OperatorOption } from '../types';

/** The operators of the entries of an item that applies to the ES|QL output columns. There are no value lists and no nested entries. */
export const ESQL_OUTPUT_COLUMN_OPERATORS: readonly OperatorOption[] = [
  isOperator,
  isNotOperator,
  isOneOfOperator,
  isNotOneOfOperator,
  matchesOperator,
  doesNotMatchOperator,
  existsOperator,
  doesNotExistOperator,
];

const getOperatorEnum = (entry: BuilderEntry): OperatorEnum =>
  'operator' in entry ? (entry.operator as OperatorEnum) : OperatorEnum.INCLUDED;

/** The operator that an entry of an item that applies to the ES|QL output columns shows. */
export const getEsqlOutputColumnOperator = (entry: BuilderEntry): OperatorOption =>
  ESQL_OUTPUT_COLUMN_OPERATORS.find(
    ({ operator, type }) => operator === getOperatorEnum(entry) && type === entry.type
  ) ?? isOperator;

const getField = (entry: BuilderEntry): string => (entry.field != null ? entry.field : '');

const getId = (entry: BuilderEntry): string => ('id' in entry && entry.id ? entry.id : uuidv4());

/** The entry that the "Add condition" button adds to an item that applies to the ES|QL output columns. */
export const getDefaultEsqlOutputColumnEntry = (): EmptyEntry => ({
  field: '',
  id: uuidv4(),
  operator: OperatorEnum.INCLUDED,
  type: OperatorTypeEnum.MATCH,
  value: '',
});

const withValue = (
  entry: BuilderEntry,
  type: OperatorTypeEnum.MATCH | OperatorTypeEnum.MATCH_ANY | OperatorTypeEnum.WILDCARD,
  value: string | string[]
): EmptyEntry => ({
  field: getField(entry),
  id: getId(entry),
  operator: getOperatorEnum(entry),
  type,
  value,
});

/** Sets the field. The user types the name of the column, which can be any name. */
export const getEntryOnEsqlOutputColumnFieldChange = (
  entry: BuilderEntry,
  field: string
): BuilderEntry => ({ ...entry, field });

/** Sets the operator and keeps the value when its shape stays the same. */
export const getEntryOnEsqlOutputColumnOperatorChange = (
  entry: BuilderEntry,
  newOperator: OperatorOption
): BuilderEntry => {
  const previousOperator = getEsqlOutputColumnOperator(entry);
  const sameShape = previousOperator.type === newOperator.type;
  const previousValue = 'value' in entry ? entry.value : undefined;
  const base = {
    field: getField(entry),
    id: getId(entry),
    operator: newOperator.operator,
  };

  switch (newOperator.type) {
    case OperatorTypeEnum.MATCH_ANY:
      return {
        ...base,
        type: OperatorTypeEnum.MATCH_ANY,
        value: sameShape && Array.isArray(previousValue) ? previousValue : [],
      };
    case OperatorTypeEnum.WILDCARD:
      return {
        ...base,
        type: OperatorTypeEnum.WILDCARD,
        value: sameShape && typeof previousValue === 'string' ? previousValue : '',
      };
    case OperatorTypeEnum.EXISTS:
      return { ...base, type: OperatorTypeEnum.EXISTS };
    default:
      return {
        ...base,
        type: OperatorTypeEnum.MATCH,
        value:
          typeof previousValue === 'string' && newOperator.type === previousOperator.type
            ? previousValue
            : '',
      };
  }
};

export const getEntryOnEsqlOutputColumnValueChange = (
  entry: BuilderEntry,
  value: string | string[]
): BuilderEntry => {
  if (entry.type === OperatorTypeEnum.MATCH_ANY) {
    return withValue(entry, OperatorTypeEnum.MATCH_ANY, Array.isArray(value) ? value : [value]);
  }
  if (entry.type === OperatorTypeEnum.WILDCARD) {
    return withValue(entry, OperatorTypeEnum.WILDCARD, Array.isArray(value) ? '' : value);
  }
  return withValue(entry, OperatorTypeEnum.MATCH, Array.isArray(value) ? '' : value);
};

/**
 * Whether an entry of an item that applies to the ES|QL output columns can be saved: it has a field and a value, which an exists entry
 * does not have.
 */
export const isEsqlOutputColumnEntryComplete = (entry: BuilderEntry): boolean => {
  if (
    entry.field == null ||
    entry.field.trim() === '' ||
    !isEsqlOutputColumnEntryType(entry.type)
  ) {
    return false;
  }
  if (entry.type === OperatorTypeEnum.EXISTS) {
    return true;
  }
  const value = 'value' in entry ? entry.value : undefined;
  return Array.isArray(value)
    ? value.length > 0 && value.every((item) => item.trim() !== '')
    : typeof value === 'string' && value.trim() !== '';
};
