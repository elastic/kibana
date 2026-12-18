/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Address, address group, tag and external dynamic list actions (Objects API). */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { idSegment, scmRequest } from './client';
import type { JsonObject } from './client';
import { OBJECTS_PATH } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  CreateAddressGroupInput,
  CreateAddressInput,
  CreateExternalDynamicListInput,
  CreateTagInput,
  IdInput,
  ListInput,
  UpdateAddressGroupInput,
  UpdateAddressInput,
  UpdateExternalDynamicListInput,
  UpdateTagInput,
} from './types';
import {
  CreateAddressGroupInputSchema,
  CreateAddressInputSchema,
  CreateExternalDynamicListInputSchema,
  CreateTagInputSchema,
  IdInputSchema,
  ListAddressesInputSchema,
  ListAddressGroupsInputSchema,
  ListExternalDynamicListsInputSchema,
  ListTagsInputSchema,
  UpdateAddressGroupInputSchema,
  UpdateAddressInputSchema,
  UpdateExternalDynamicListInputSchema,
  UpdateTagInputSchema,
} from './types';

type Collection = 'addresses' | 'address-groups' | 'tags' | 'external-dynamic-lists';

const path = (collection: Collection, id?: string) =>
  `${OBJECTS_PATH}/${collection}${id === undefined ? '' : `/${idSegment(id)}`}`;

const listObjects = (
  ctx: ActionContext,
  action: string,
  collection: Collection,
  input: ListInput
) =>
  scmRequest(ctx, {
    action,
    method: 'GET',
    path: path(collection),
    params: { folder: input.folder, name: input.name, limit: input.limit, offset: input.offset },
  });

const createObject = (ctx: ActionContext, action: string, collection: Collection, data: unknown) =>
  scmRequest(ctx, { action, method: 'POST', path: path(collection), data });

const updateObject = (
  ctx: ActionContext,
  action: string,
  collection: Collection,
  id: string,
  data: unknown
) => scmRequest(ctx, { action, method: 'PUT', path: path(collection, id), data });

const deleteObject = (ctx: ActionContext, action: string, collection: Collection, id: string) =>
  scmRequest(ctx, { action, method: 'DELETE', path: path(collection, id) });

const addressBody = (input: CreateAddressInput) => ({
  folder: input.folder,
  name: input.name,
  description: input.description,
  tag: input.tag,
  ip_netmask: input.ipNetmask,
  ip_range: input.ipRange,
  ip_wildcard: input.ipWildcard,
  fqdn: input.fqdn,
});

const tagBody = (input: CreateTagInput) => ({
  folder: input.folder,
  name: input.name,
  color: input.color,
  comments: input.comments,
});

/** The recurring object of a feed: {daily: {at}}, {weekly: {day_of_week, at}}, ... */
const recurringOf = (input: CreateExternalDynamicListInput) => {
  const at = input.at ?? '00';
  switch (input.recurring) {
    case undefined:
      return undefined;
    case 'daily':
      return { daily: { at } };
    case 'weekly':
      return { weekly: { day_of_week: input.dayOfWeek, at } };
    case 'monthly':
      return { monthly: { day_of_month: input.dayOfMonth, at } };
    default:
      return { [input.recurring]: {} };
  }
};

const edlBody = (input: CreateExternalDynamicListInput) => ({
  folder: input.folder,
  name: input.name,
  type: {
    [input.type]: {
      url: input.url,
      description: input.description,
      exception_list: input.exceptionList,
      certificate_profile: input.certificateProfile,
      expand_domain: input.expandDomain,
      recurring: recurringOf(input),
    },
  },
});

interface AddressGroup extends JsonObject {
  id: string;
  name: string;
  static?: string[];
}

/**
 * Merges addMembers and removeMembers into the static list of a group. The vendor only takes the
 * whole group (PUT), so the group is read first; nothing is written when no member changes.
 */
const updateGroupMembers = async (ctx: ActionContext, input: UpdateAddressGroupInput) => {
  const action = 'updateAddressGroup';
  const group = await scmRequest<AddressGroup>(ctx, {
    action,
    method: 'GET',
    path: path('address-groups', input.id),
  });
  const current = group.static;
  if (current === undefined) {
    throw new Error(
      `${action}: address group ${group.name} is dynamic; change its tag filter instead.`
    );
  }
  const addMembers = [...new Set(input.addMembers ?? [])];
  const removeMembers = new Set(input.removeMembers ?? []);
  const added = addMembers.filter((name) => !current.includes(name));
  const removed = current.filter((name) => removeMembers.has(name));
  const skipped = [
    ...addMembers.filter((name) => current.includes(name)),
    ...[...removeMembers].filter((name) => !current.includes(name)),
  ];
  if (added.length === 0 && removed.length === 0) {
    return { ...group, added, removed, skipped };
  }
  const { id, ...body } = group;
  const updated = await updateObject(ctx, action, 'address-groups', id, {
    ...body,
    static: [...current.filter((name) => !removeMembers.has(name)), ...added],
  });
  return { ...updated, added, removed, skipped };
};

export const objectActions: ConnectorSpec['actions'] = {
  listAddresses: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAddresses,
    input: ListAddressesInputSchema,
    handler: (ctx, input: ListInput) => listObjects(ctx, 'listAddresses', 'addresses', input),
  },
  createAddress: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createAddress,
    input: CreateAddressInputSchema,
    handler: (ctx, input: CreateAddressInput) =>
      createObject(ctx, 'createAddress', 'addresses', addressBody(input)),
  },
  updateAddress: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateAddress,
    input: UpdateAddressInputSchema,
    handler: (ctx, { id, ...input }: UpdateAddressInput) =>
      updateObject(ctx, 'updateAddress', 'addresses', id, addressBody(input)),
  },
  deleteAddress: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteAddress,
    input: IdInputSchema('Address'),
    handler: (ctx, input: IdInput) => deleteObject(ctx, 'deleteAddress', 'addresses', input.id),
  },

  listAddressGroups: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listAddressGroups,
    input: ListAddressGroupsInputSchema,
    handler: (ctx, input: ListInput) =>
      listObjects(ctx, 'listAddressGroups', 'address-groups', input),
  },
  createAddressGroup: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createAddressGroup,
    input: CreateAddressGroupInputSchema,
    handler: (ctx, input: CreateAddressGroupInput) =>
      createObject(ctx, 'createAddressGroup', 'address-groups', {
        folder: input.folder,
        name: input.name,
        description: input.description,
        tag: input.tag,
        static: input.static,
        dynamic: input.dynamicFilter === undefined ? undefined : { filter: input.dynamicFilter },
      }),
  },
  updateAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateAddressGroup,
    input: UpdateAddressGroupInputSchema,
    handler: (ctx, input: UpdateAddressGroupInput) => updateGroupMembers(ctx, input),
  },
  deleteAddressGroup: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteAddressGroup,
    input: IdInputSchema('Address group'),
    handler: (ctx, input: IdInput) =>
      deleteObject(ctx, 'deleteAddressGroup', 'address-groups', input.id),
  },

  listTags: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listTags,
    input: ListTagsInputSchema,
    handler: (ctx, input: ListInput) => listObjects(ctx, 'listTags', 'tags', input),
  },
  createTag: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createTag,
    input: CreateTagInputSchema,
    handler: (ctx, input: CreateTagInput) => createObject(ctx, 'createTag', 'tags', tagBody(input)),
  },
  updateTag: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateTag,
    input: UpdateTagInputSchema,
    handler: (ctx, { id, ...input }: UpdateTagInput) =>
      updateObject(ctx, 'updateTag', 'tags', id, tagBody(input)),
  },
  deleteTag: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteTag,
    input: IdInputSchema('Tag'),
    handler: (ctx, input: IdInput) => deleteObject(ctx, 'deleteTag', 'tags', input.id),
  },

  listExternalDynamicLists: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listExternalDynamicLists,
    input: ListExternalDynamicListsInputSchema,
    handler: (ctx, input: ListInput) =>
      listObjects(ctx, 'listExternalDynamicLists', 'external-dynamic-lists', input),
  },
  createExternalDynamicList: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createExternalDynamicList,
    input: CreateExternalDynamicListInputSchema,
    handler: (ctx, input: CreateExternalDynamicListInput) =>
      createObject(ctx, 'createExternalDynamicList', 'external-dynamic-lists', edlBody(input)),
  },
  updateExternalDynamicList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateExternalDynamicList,
    input: UpdateExternalDynamicListInputSchema,
    handler: (ctx, { id, ...input }: UpdateExternalDynamicListInput) =>
      updateObject(ctx, 'updateExternalDynamicList', 'external-dynamic-lists', id, edlBody(input)),
  },
  deleteExternalDynamicList: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteExternalDynamicList,
    input: IdInputSchema('External dynamic list'),
    handler: (ctx, input: IdInput) =>
      deleteObject(ctx, 'deleteExternalDynamicList', 'external-dynamic-lists', input.id),
  },
};
