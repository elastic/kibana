/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Security rule, URL category and quarantined device actions. */

import type { ConnectorSpec } from '../../connector_spec';
import { idSegment, scmRequest, unique } from './client';
import { OBJECTS_PATH, SECURITY_PATH } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  CreateSecurityRuleInput,
  CreateUrlCategoryInput,
  ListQuarantinedDevicesInput,
  ListSecurityRulesInput,
  ListUrlCategoriesInput,
  QuarantineHostInput,
  ReleaseQuarantinedHostInput,
  UpdateSecurityRuleInput,
  UpdateUrlCategoryInput,
} from './policy_types';
import {
  CreateSecurityRuleInputSchema,
  CreateUrlCategoryInputSchema,
  ListCustomUrlCategoriesInputSchema,
  ListQuarantinedDevicesInputSchema,
  ListSecurityRulesInputSchema,
  ListUrlCategoriesInputSchema,
  QuarantineHostInputSchema,
  ReleaseQuarantinedHostInputSchema,
  UpdateSecurityRuleInputSchema,
  UpdateUrlCategoryInputSchema,
} from './policy_types';
import type { IdInput, ListInput } from './types';
import { IdInputSchema } from './types';

const RULES_PATH = `${SECURITY_PATH}/security-rules`;
const URL_CATEGORIES_PATH = `${SECURITY_PATH}/url-categories`;
const QUARANTINE_PATH = `${OBJECTS_PATH}/quarantined-devices`;

const ANY = ['any'];

/** A security rule object; the lists the vendor requires default to ["any"]. */
const ruleBody = (input: Omit<UpdateSecurityRuleInput, 'id'>) => ({
  policy_type: 'Security',
  folder: input.folder,
  name: input.name,
  description: input.description,
  action: input.action,
  from: unique(input.from) ?? ANY,
  to: unique(input.to) ?? ANY,
  source: unique(input.source) ?? ANY,
  destination: unique(input.destination) ?? ANY,
  source_user: unique(input.sourceUser) ?? ANY,
  application: unique(input.application) ?? ANY,
  service: unique(input.service) ?? ANY,
  category: unique(input.category) ?? ANY,
  negate_source: input.negateSource,
  negate_destination: input.negateDestination,
  profile_setting: input.profileGroup ? { group: [input.profileGroup] } : undefined,
  schedule: input.schedule,
  source_hip: unique(input.sourceHip),
  destination_hip: unique(input.destinationHip),
  tenant_restrictions: unique(input.tenantRestrictions),
  enabled_devices: unique(input.enabledDevices)?.map((name) => ({ name })),
  tag: unique(input.tag),
  disabled: input.disabled,
  log_setting: input.logSetting,
  log_start: input.logStart,
  log_end: input.logEnd,
});

const urlCategoryBody = (input: CreateUrlCategoryInput) => ({
  folder: input.folder,
  name: input.name,
  description: input.description,
  type: input.type,
  list: input.list,
});

export const policyActions: ConnectorSpec['actions'] = {
  listSecurityRules: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listSecurityRules,
    input: ListSecurityRulesInputSchema,
    handler: (ctx, input: ListSecurityRulesInput) =>
      scmRequest(ctx, {
        action: 'listSecurityRules',
        method: 'GET',
        path: RULES_PATH,
        params: {
          position: input.position,
          folder: input.folder,
          name: input.name,
          limit: input.limit,
          offset: input.offset,
        },
      }),
  },
  createSecurityRule: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createSecurityRule,
    input: CreateSecurityRuleInputSchema,
    handler: (ctx, { position, ...input }: CreateSecurityRuleInput) =>
      scmRequest(ctx, {
        action: 'createSecurityRule',
        method: 'POST',
        path: RULES_PATH,
        params: { position },
        data: ruleBody(input),
      }),
  },
  updateSecurityRule: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateSecurityRule,
    input: UpdateSecurityRuleInputSchema,
    handler: (ctx, { id, ...input }: UpdateSecurityRuleInput) =>
      scmRequest(ctx, {
        action: 'updateSecurityRule',
        method: 'PUT',
        path: `${RULES_PATH}/${idSegment(id)}`,
        data: ruleBody(input),
      }),
  },
  deleteSecurityRule: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteSecurityRule,
    input: IdInputSchema('Security rule'),
    handler: (ctx, input: IdInput) =>
      scmRequest(ctx, {
        action: 'deleteSecurityRule',
        method: 'DELETE',
        path: `${RULES_PATH}/${idSegment(input.id)}`,
      }),
  },

  listCustomUrlCategories: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listCustomUrlCategories,
    input: ListCustomUrlCategoriesInputSchema,
    handler: (ctx, input: ListInput) =>
      scmRequest(ctx, {
        action: 'listCustomUrlCategories',
        method: 'GET',
        path: URL_CATEGORIES_PATH,
        params: {
          folder: input.folder,
          name: input.name,
          limit: input.limit,
          offset: input.offset,
        },
      }),
  },
  listUrlCategories: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listUrlCategories,
    input: ListUrlCategoriesInputSchema,
    handler: (ctx, input: ListUrlCategoriesInput) =>
      scmRequest(ctx, {
        action: 'listUrlCategories',
        method: 'GET',
        path: `${SECURITY_PATH}/url-filtering-categories`,
        params: { folder: input.folder },
      }),
  },
  createUrlCategory: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createUrlCategory,
    input: CreateUrlCategoryInputSchema,
    handler: (ctx, input: CreateUrlCategoryInput) =>
      scmRequest(ctx, {
        action: 'createUrlCategory',
        method: 'POST',
        path: URL_CATEGORIES_PATH,
        data: urlCategoryBody(input),
      }),
  },
  updateUrlCategory: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateUrlCategory,
    input: UpdateUrlCategoryInputSchema,
    handler: (ctx, { id, ...input }: UpdateUrlCategoryInput) =>
      scmRequest(ctx, {
        action: 'updateUrlCategory',
        method: 'PUT',
        path: `${URL_CATEGORIES_PATH}/${idSegment(id)}`,
        data: urlCategoryBody(input),
      }),
  },
  deleteUrlCategory: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteUrlCategory,
    input: IdInputSchema('Custom URL category'),
    handler: (ctx, input: IdInput) =>
      scmRequest(ctx, {
        action: 'deleteUrlCategory',
        method: 'DELETE',
        path: `${URL_CATEGORIES_PATH}/${idSegment(input.id)}`,
      }),
  },

  listQuarantinedDevices: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listQuarantinedDevices,
    input: ListQuarantinedDevicesInputSchema,
    handler: (ctx, input: ListQuarantinedDevicesInput) =>
      scmRequest(ctx, {
        action: 'listQuarantinedDevices',
        method: 'GET',
        path: QUARANTINE_PATH,
        params: { host_id: input.hostId, serial_number: input.serialNumber },
      }),
  },
  quarantineHost: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.quarantineHost,
    input: QuarantineHostInputSchema,
    handler: (ctx, input: QuarantineHostInput) =>
      scmRequest(ctx, {
        action: 'quarantineHost',
        method: 'POST',
        path: QUARANTINE_PATH,
        data: { host_id: input.hostId, serial_number: input.serialNumber },
      }),
  },
  releaseQuarantinedHost: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.releaseQuarantinedHost,
    input: ReleaseQuarantinedHostInputSchema,
    handler: (ctx, input: ReleaseQuarantinedHostInput) =>
      scmRequest(ctx, {
        action: 'releaseQuarantinedHost',
        method: 'DELETE',
        path: QUARANTINE_PATH,
        params: { host_id: input.hostId },
      }),
  },
};
