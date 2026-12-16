/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import { schema } from '@kbn/config-schema';
import {
  EXPORT_PROVIDER_ACCOUNT_KEY_MAX_LENGTH,
  EXPORT_PROVIDER_ID_MAX_LENGTH,
  EXPORT_PROVIDER_ID_PATTERN,
} from '../../../endpoint/service/response_actions/export_providers';
import type { PolicyData } from '../../../endpoint/types';

/** Request schema of `PUT EXPORT_PROVIDER_KEY_ROUTE` */
export const SetExportProviderKeyRequestSchema = {
  params: schema.object({
    package_policy_id: schema.savedObjectId(),
    // The rule of a provider `id`, so only possible ids reach the handler and its audit events.
    // A fixed message: the error doesn't repeat the value.
    provider_id: schema.boundedString({
      minLength: 1,
      maxLength: EXPORT_PROVIDER_ID_MAX_LENGTH,
      validate: (value) =>
        EXPORT_PROVIDER_ID_PATTERN.test(value)
          ? undefined
          : 'must contain only letters, digits, "_" and "-"',
    }),
  }),
  body: schema.object({
    type: schema.literal('account_key'),
    // The format is checked by the handler, so the error never repeats the value
    account_key: schema.boundedString({ maxLength: EXPORT_PROVIDER_ACCOUNT_KEY_MAX_LENGTH }),
    /** The package policy `version` the caller last saw */
    package_policy_version: schema.savedObjectVersion(),
  }),
};

export type SetExportProviderKeyRequestParams = TypeOf<
  typeof SetExportProviderKeyRequestSchema.params
>;

export type SetExportProviderKeyRequestBody = TypeOf<typeof SetExportProviderKeyRequestSchema.body>;

export interface SetExportProviderKeyResponse {
  /** The updated package policy; it holds only the key reference */
  item: PolicyData;
}

/** Request schema of `GET EXPORT_PROVIDER_KEY_STATUS_ROUTE` */
export const GetExportProviderKeyStatusRequestSchema = {
  params: schema.object({
    package_policy_id: schema.savedObjectId(),
  }),
};

export type GetExportProviderKeyStatusRequestParams = TypeOf<
  typeof GetExportProviderKeyStatusRequestSchema.params
>;
