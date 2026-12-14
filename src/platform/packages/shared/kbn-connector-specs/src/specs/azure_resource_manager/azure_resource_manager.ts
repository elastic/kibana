/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';

const ARM = 'https://management.azure.com';
const STORAGE_VERSION = '2023-05-01';
const defaults = { scope: `${ARM}/.default` };
const overrides = {
  meta: {
    scope: { hidden: true },
    tokenUrl: { placeholder: 'https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token' },
  },
};

const config = lazySchema(() =>
  z.object({
    subscriptionId: z.string().guid().meta({ widget: 'text', label: 'Subscription ID' }),
    resourceGroup: z
      .string()
      .min(1)
      .max(90)
      .regex(/^[\p{L}\p{M}\p{N}_.()-]*[\p{L}\p{M}\p{N}_()-]$/u)
      .meta({ widget: 'text', label: 'Resource group' }),
  })
);

const vmInput = lazySchema(() =>
  z.object({
    vmName: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9._-]*[a-zA-Z0-9_])?$/)
      .describe('Virtual machine name in the configured resource group'),
  })
);
const storageInput = lazySchema(() =>
  z.object({
    accountName: z
      .string()
      .min(3)
      .max(24)
      .regex(/^[a-z0-9]+$/)
      .describe('Storage account name in the configured resource group'),
  })
);

function groupUrl(ctx: ActionContext) {
  const { subscriptionId, resourceGroup } = config.parse(ctx.config);
  return `${ARM}/subscriptions/${subscriptionId}/resourceGroups/${encodeURIComponent(
    resourceGroup
  )}`;
}

function accountUrl(ctx: ActionContext, accountName: string) {
  return `${groupUrl(ctx)}/providers/Microsoft.Storage/storageAccounts/${encodeURIComponent(
    accountName
  )}`;
}

export const AzureResourceManager: ConnectorSpec = {
  metadata: {
    id: '.azure_resource_manager',
    displayName: 'Azure Resource Manager',
    description: i18n.translate('connectorSpecs.azureResourceManager.metadata.description', {
      defaultMessage: 'Read VM status and storage settings in one Azure resource group.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },
  schema: config,
  auth: {
    types: [
      { type: 'oauth_client_credentials', defaults, overrides },
      {
        type: 'oauth_client_credentials_private_key_jwt',
        defaults: { ...defaults, algorithm: 'PS256', certificateBinding: 'x5t#S256' },
        overrides,
      },
    ],
  },
  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.azureResourceManager.test.description', {
      defaultMessage: 'Read the configured resource group.',
    }),
    handler: async (ctx) => {
      const { data } = await ctx.client.get(groupUrl(ctx), {
        params: { 'api-version': '2021-04-01' },
      });
      return { id: data.id, location: data.location };
    },
  },
  actions: {
    getVirtualMachineStatus: {
      isTool: true,
      scope: 'read',
      description: 'Read the current power and provisioning states of a named Azure VM.',
      input: vmInput,
      handler: async (ctx, { vmName }: z.infer<typeof vmInput>) => {
        const url = `${groupUrl(
          ctx
        )}/providers/Microsoft.Compute/virtualMachines/${encodeURIComponent(vmName)}/instanceView`;
        const { data } = await ctx.client.get(url, { params: { 'api-version': '2024-07-01' } });
        const state = (prefix: string) =>
          data.statuses?.find((item: { code?: string }) => item.code?.startsWith(prefix))?.code ??
          null;
        return {
          vmName,
          powerState: state('PowerState/'),
          provisioningState: state('ProvisioningState/'),
        };
      },
    },
    getStorageAccount: {
      isTool: true,
      scope: 'read',
      description:
        'Read network defaults and HTTPS requirements for a named Azure storage account.',
      input: storageInput,
      handler: async (ctx, { accountName }: z.infer<typeof storageInput>) => {
        const { data } = await ctx.client.get(accountUrl(ctx, accountName), {
          params: { 'api-version': STORAGE_VERSION },
        });
        const { publicNetworkAccess, networkAcls, supportsHttpsTrafficOnly } = data.properties;
        return {
          accountName,
          publicNetworkAccess: publicNetworkAccess ?? null,
          defaultAction: networkAcls?.defaultAction ?? null,
          httpsOnly: supportsHttpsTrafficOnly ?? null,
        };
      },
    },
    getBlobServiceProperties: {
      isTool: true,
      scope: 'read',
      description: 'Read blob and container soft delete policies and blob versioning settings.',
      input: storageInput,
      handler: async (ctx, { accountName }: z.infer<typeof storageInput>) => {
        const { data } = await ctx.client.get(
          `${accountUrl(ctx, accountName)}/blobServices/default`,
          {
            params: { 'api-version': STORAGE_VERSION },
          }
        );
        const { deleteRetentionPolicy, containerDeleteRetentionPolicy, isVersioningEnabled } =
          data.properties;
        return {
          accountName,
          deleteRetentionPolicy: deleteRetentionPolicy ?? null,
          containerDeleteRetentionPolicy: containerDeleteRetentionPolicy ?? null,
          isVersioningEnabled: isVersioningEnabled ?? null,
        };
      },
    },
  },
};
