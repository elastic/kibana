/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import dateMath from '@kbn/datemath';
import type { Filter, RangeFilter, ScriptedRangeFilter } from '@kbn/es-query';
import { isCombinedFilter, isRangeFilter } from '@kbn/es-query';
import { ES_FIELD_TYPES } from '@kbn/field-types';
import isSemverValid from 'semver/functions/valid';
import { isFilterable, IpAddress } from '@kbn/data-plugin/common';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import type { Operator } from './filter_operators';
import { FILTER_OPERATORS, OPERATORS } from './filter_operators';

export function getFieldFromFilter(filter: Filter, indexPattern?: FilterableSource) {
  return indexPattern?.fields.find((field) => field.name === filter.meta.key);
}

function getRangeOperatorFromFilter({
  meta: { params: { gte, gt, lte, lt } = {}, negate },
}: RangeFilter | ScriptedRangeFilter) {
  if (negate) {
    // if filter is negated, always use 'is not between' operator
    return OPERATORS.NOT_BETWEEN;
  }
  const left = gte ?? gt;
  const right = lte ?? lt;

  if (left !== undefined && right === undefined) {
    return OPERATORS.GREATER_OR_EQUAL;
  }

  if (left === undefined && right !== undefined) {
    return OPERATORS.LESS;
  }
  return OPERATORS.BETWEEN;
}

export function getOperatorFromFilter(filter: Filter) {
  return FILTER_OPERATORS.find((operator) => {
    if (isRangeFilter(filter)) {
      return getRangeOperatorFromFilter(filter) === operator.id;
    }
    // Treat missing meta.negate as false so stored filters without negate (e.g. from toStoredFilter) still match
    const negate = filter.meta.negate ?? false;
    return filter.meta.type === operator.type && negate === operator.negate;
  });
}

export function getFilterableFields(indexPattern: FilterableSource) {
  return indexPattern.fields.filter(isFilterable);
}

export function getOperatorOptions(field: FilterableField) {
  return FILTER_OPERATORS.filter((operator) => {
    if (operator.field) return operator.field(field);
    if (operator.fieldTypes) return operator.fieldTypes.includes(field.type);
    return true;
  });
}

export function validateParams(params: any, field: FilterableField) {
  switch (field?.type) {
    case 'date':
      const moment = typeof params === 'string' ? dateMath.parse(params) : null;
      return Boolean(typeof params === 'string' && moment && moment.isValid());
    case 'ip':
      try {
        return Boolean(new IpAddress(params));
      } catch (e) {
        return false;
      }
    case 'string':
      if (field.esTypes?.includes(ES_FIELD_TYPES.VERSION)) {
        return isSemverValid(params);
      }
      return true;
    case 'boolean':
      return typeof params === 'boolean';
    default:
      return true;
  }
}

export function isFilterValid(
  indexPattern?: FilterableSource,
  field?: FilterableField,
  operator?: Operator,
  params?: any
) {
  if (!indexPattern || !field || !operator) {
    return false;
  }

  switch (operator.type) {
    case 'phrase':
      return (
        (field.type !== 'string' || (params !== undefined && params !== null)) &&
        validateParams(params, field)
      );
    case 'phrases':
      if (!Array.isArray(params) || !params.length) {
        return false;
      }
      return params.every((phrase) => validateParams(phrase, field));
    case 'range':
      if (typeof params !== 'object') {
        return false;
      }
      return (
        (!params.from || validateParams(params.from, field)) &&
        (!params.to || validateParams(params.to, field))
      );
    case 'exists':
      return true;
    default:
      throw new Error(`Unknown operator type: ${operator.type}`);
  }
}

export const getDataViewName = (dataView?: FilterableSource): string =>
  dataView?.getName?.() ?? dataView?.name ?? dataView?.title ?? '';

/** Points a filter, and the nested filters of a combined one, from one data view to another. */
export const rebindFilterDataView = (filter: Filter, fromId?: string, toId?: string): Filter => ({
  ...filter,
  meta: {
    ...filter.meta,
    ...(filter.meta.index === fromId && { index: toId }),
    ...(isCombinedFilter(filter) && {
      params: filter.meta.params.map((nested) => rebindFilterDataView(nested, fromId, toId)),
    }),
  },
});
