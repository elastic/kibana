/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout-security';
import { RULE_EXCEPTIONS_INDEX_PREFIX } from './rule_exceptions_role';

export const EXISTING_ITEM_NAME = 'Sample Exception List Item 2';

export const getSourceIndexName = (spaceId: string) => `${RULE_EXCEPTIONS_INDEX_PREFIX}-${spaceId}`;

export const getExceptionListId = (spaceId: string) => `scout-rule-exceptions-${spaceId}`;

export const createSourceIndex = async (esClient: EsClient, index: string) => {
  await esClient.indices.delete({ index, ignore_unavailable: true });
  await esClient.indices.create({
    index,
    mappings: {
      properties: {
        '@timestamp': { type: 'date' },
        agent: { properties: { name: { type: 'keyword' } } },
        unique_value: { properties: { test: { type: 'keyword' } } },
      },
    },
  });
};

export const createExceptionListWithItem = async ({
  kbnClient,
  spaceId,
}: {
  kbnClient: KbnClient;
  spaceId: string;
}) => {
  const listId = getExceptionListId(spaceId);
  const { data: list } = await kbnClient.request<{ id: string }>({
    method: 'POST',
    path: `/s/${spaceId}/api/exception_lists`,
    body: {
      list_id: listId,
      name: `Scout rule exceptions ${spaceId}`,
      description: 'Shared exception list of the rule exceptions specs',
      type: 'detection',
      namespace_type: 'single',
    },
    retries: 0,
  });
  await kbnClient.request({
    method: 'POST',
    path: `/s/${spaceId}/api/exception_lists/items`,
    body: {
      list_id: listId,
      item_id: 'simple_list_item',
      name: EXISTING_ITEM_NAME,
      description: 'Test exception item 2',
      type: 'simple',
      namespace_type: 'single',
      tags: [],
      entries: [
        { field: 'unique_value.test', operator: 'included', type: 'match_any', value: ['foo'] },
      ],
    },
    retries: 0,
  });
  return { id: list.id, listId };
};

export const deleteExceptionList = async ({
  kbnClient,
  spaceId,
}: {
  kbnClient: KbnClient;
  spaceId: string;
}) => {
  await kbnClient.request({
    method: 'DELETE',
    path: `/s/${spaceId}/api/exception_lists?list_id=${getExceptionListId(
      spaceId
    )}&namespace_type=single`,
    ignoreErrors: [404],
  });
};
