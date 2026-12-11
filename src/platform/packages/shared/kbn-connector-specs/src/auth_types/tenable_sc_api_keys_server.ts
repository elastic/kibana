/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import {
  TenableScApiKeysAuth as TenableScApiKeysAuthDefinition,
  type TenableScApiKeysAuthSchema,
} from './tenable_sc_api_keys';
import { configurePemCaTls } from './pem_ca_tls_helpers';

/**
 * The header Security Center reads API keys from.
 * @see https://docs.tenable.com/security-center/Content/GenerateAPIKey.htm
 */
export const buildTenableScApiKeyHeader = (accessKey: string, secretKey: string): string =>
  `accesskey=${accessKey}; secretkey=${secretKey};`;

export const TenableScApiKeysAuth: AuthTypeSpec<TenableScApiKeysAuthSchema> = {
  ...TenableScApiKeysAuthDefinition,
  configure: async (
    ctx: AuthContext,
    axiosInstance: AxiosInstance,
    secret: TenableScApiKeysAuthSchema
  ): Promise<AxiosInstance> => {
    axiosInstance.defaults.headers.common['x-apikey'] = buildTenableScApiKeyHeader(
      secret.accessKey,
      secret.secretKey
    );

    return configurePemCaTls(ctx, axiosInstance, secret);
  },
};
