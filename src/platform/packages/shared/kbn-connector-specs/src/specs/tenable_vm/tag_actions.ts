/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { segment, tenableRequest } from './client';
import type { ListAssetTagsInput, ListTagValuesInput, TagAssignmentInput } from './types';
import {
  ListAssetTagsInputSchema,
  ListTagValuesInputSchema,
  TagAssignmentInputSchema,
} from './types';

const changeAssignments = async (
  ctx: ActionContext,
  action: 'tagAssets' | 'untagAssets',
  { assets, tags }: TagAssignmentInput
) => {
  const { data } = await tenableRequest(ctx, action, {
    method: 'POST',
    url: '/tags/assets/assignments',
    data: { action: action === 'tagAssets' ? 'add' : 'remove', assets, tags },
  });
  return data;
};

export const tagActions: ConnectorSpec['actions'] = {
  listTagValues: {
    isTool: true,
    scope: 'read',
    description:
      'List tag values with their uuid, category_name and value, with offset and limit paging. Filter with field:operator:value, for example category_name:eq:Location or value:match:prod.',
    input: ListTagValuesInputSchema,
    handler: async (ctx, { filter, limit, offset, sort }: ListTagValuesInput) => {
      const { data } = await tenableRequest(ctx, 'listTagValues', {
        method: 'GET',
        url: '/tags/values',
        params: { f: filter, limit, offset, sort },
      });
      return data;
    },
  },

  listAssetTags: {
    isTool: true,
    scope: 'read',
    description:
      'List the tags assigned to one asset: value_uuid, category_name, value and source. Use it to check which tags an asset has.',
    input: ListAssetTagsInputSchema,
    handler: async (ctx, { assetUuid }: ListAssetTagsInput) => {
      const { data } = await tenableRequest(ctx, 'listAssetTags', {
        method: 'GET',
        url: `/tags/assets/${segment(assetUuid)}/assignments`,
      });
      return data;
    },
  },

  tagAssets: {
    isTool: false,
    scope: 'write',
    description:
      'Assign tag values (uuids from listTagValues) to assets (uuids from searchAssets). Tenable applies the change as a job and returns job_uuid; the tags show on the assets after a few seconds (check with listAssetTags). untagAssets reverses it.',
    input: TagAssignmentInputSchema,
    handler: async (ctx, input: TagAssignmentInput) => changeAssignments(ctx, 'tagAssets', input),
  },

  untagAssets: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove tag value assignments (uuids from listTagValues or listAssetTags) from assets. Tenable applies the change as a job and returns job_uuid; check with listAssetTags after a few seconds.',
    input: TagAssignmentInputSchema,
    handler: async (ctx, input: TagAssignmentInput) => changeAssignments(ctx, 'untagAssets', input),
  },
};
