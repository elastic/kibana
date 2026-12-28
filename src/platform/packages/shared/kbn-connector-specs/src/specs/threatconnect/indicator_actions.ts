/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { apiUrl, buildTql, namedList, ownerParams, tcRequest, tqlString } from './client';
import { FILE_HASH, FILE_HASH_FIELD, FILE_HASH_TQL, INDICATOR_VALUE_FIELD } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  AddIndicatorAttributeInput,
  CreateIndicatorInput,
  DeleteIndicatorInput,
  ListIndicatorsInput,
  LookupIndicatorInput,
  TagIndicatorInput,
  UpdateIndicatorInput,
} from './types';
import {
  AddIndicatorAttributeInputSchema,
  CreateIndicatorInputSchema,
  DeleteIndicatorInputSchema,
  ListIndicatorsInputSchema,
  LookupIndicatorInputSchema,
  TagIndicatorInputSchema,
  UpdateIndicatorInputSchema,
} from './types';

/** The create body: the type, the value in its type field, and the optional fields given. */
const createIndicatorBody = (input: CreateIndicatorInput) => {
  const valueField =
    input.type === 'File' ? FILE_HASH_FIELD[input.value.length] : INDICATOR_VALUE_FIELD[input.type];
  const attributes = [
    ...(input.attributes ?? []),
    ...(input.description !== undefined
      ? [{ type: 'Description', value: input.description, default: true }]
      : []),
  ];
  return {
    type: input.type,
    [valueField]: input.value,
    ...(input.type === 'Registry Key'
      ? { 'Value Name': input.registryValueName, 'Value Type': input.registryValueType }
      : {}),
    ...(input.rating !== undefined ? { rating: input.rating } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
    ...(input.tags ? { tags: namedList(input.tags) } : {}),
    ...(attributes.length > 0 ? { attributes: { data: attributes } } : {}),
    ...(input.securityLabels ? { securityLabels: namedList(input.securityLabels) } : {}),
  };
};

/** Matches the summary, and for a hash also a File indicator that holds it with other hashes. */
const valueClause = (value: string) => {
  const literal = tqlString(value);
  return FILE_HASH.test(value)
    ? `(summary EQ ${literal} OR ${FILE_HASH_TQL[value.length]} EQ ${literal})`
    : `summary EQ ${literal}`;
};

export const indicatorActions: ConnectorSpec['actions'] = {
  lookupIndicator: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.lookupIndicator,
    input: LookupIndicatorInputSchema,
    handler: async (ctx, input: LookupIndicatorInput) =>
      tcRequest(ctx, 'lookupIndicator', {
        method: 'GET',
        url: apiUrl(ctx, 'indicators'),
        params: {
          tql: buildTql(undefined, [
            input.value !== undefined ? valueClause(input.value) : `id EQ ${input.indicatorId}`,
            ...(input.type ? [`typeName EQ ${tqlString(input.type)}`] : []),
          ]),
          fields: ['tags', 'attributes', 'associatedGroups'],
          ...ownerParams(input.owner),
        },
      }),
  },

  createIndicator: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.createIndicator,
    input: CreateIndicatorInputSchema,
    handler: async (ctx, input: CreateIndicatorInput) =>
      tcRequest(ctx, 'createIndicator', {
        method: 'POST',
        url: apiUrl(ctx, 'indicators'),
        data: createIndicatorBody(input),
        params: ownerParams(input.owner),
      }),
  },

  updateIndicator: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateIndicator,
    input: UpdateIndicatorInputSchema,
    handler: async (ctx, { indicatorId, owner, ...changes }: UpdateIndicatorInput) =>
      tcRequest(ctx, 'updateIndicator', {
        method: 'PUT',
        url: apiUrl(ctx, 'indicators', indicatorId),
        data: changes,
        params: ownerParams(owner),
      }),
  },

  listIndicators: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listIndicators,
    input: ListIndicatorsInputSchema,
    handler: async (ctx, input: ListIndicatorsInput) =>
      tcRequest(ctx, 'listIndicators', {
        method: 'GET',
        url: apiUrl(ctx, 'indicators'),
        params: {
          tql: buildTql(input.tql, [
            ...(input.type ? [`typeName EQ ${tqlString(input.type)}`] : []),
            ...(input.tag ? [`tag EQ ${tqlString(input.tag)}`] : []),
          ]),
          sorting: input.sorting,
          resultStart: input.resultStart,
          resultLimit: input.resultLimit,
          owner: input.owner,
        },
      }),
  },

  tagIndicator: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.tagIndicator,
    input: TagIndicatorInputSchema,
    handler: async (ctx, input: TagIndicatorInput) =>
      tcRequest(ctx, 'tagIndicator', {
        method: 'PUT',
        url: apiUrl(ctx, 'indicators', input.indicatorId),
        data: { tags: { ...namedList(input.tags), ...(input.mode ? { mode: input.mode } : {}) } },
        params: { fields: ['tags'], ...ownerParams(input.owner) },
      }),
  },

  addIndicatorAttribute: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.addIndicatorAttribute,
    input: AddIndicatorAttributeInputSchema,
    handler: async (ctx, { owner, ...attribute }: AddIndicatorAttributeInput) =>
      tcRequest(ctx, 'addIndicatorAttribute', {
        method: 'POST',
        url: apiUrl(ctx, 'indicatorAttributes'),
        data: attribute,
        params: ownerParams(owner),
      }),
  },

  deleteIndicator: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteIndicator,
    input: DeleteIndicatorInputSchema,
    handler: async (ctx, input: DeleteIndicatorInput) =>
      tcRequest(ctx, 'deleteIndicator', {
        method: 'DELETE',
        url: apiUrl(ctx, 'indicators', input.indicatorId),
        params: ownerParams(input.owner),
      }),
  },
};
