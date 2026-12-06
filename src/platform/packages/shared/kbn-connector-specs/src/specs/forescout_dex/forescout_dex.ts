/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Forescout DEX connector.
 *
 * Writes host properties and list values through the Data Exchange (DEX) web service of a
 * Forescout appliance. Requests and answers are FSAPI XML documents.
 *
 * https://docs.forescout.com/eyeextend/eyeextend-dex-plugin/eyeextend-dex-plugin/about-dex.htm
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import {
  buildFsapiRequest,
  buildListRequest,
  HOSTS_API_VERSION,
  HOSTS_PATH,
  LISTS_API_VERSION,
  LISTS_PATH,
  postFsapi,
} from './client';
import {
  AddHostsToListInputSchema,
  RemoveHostsFromListInputSchema,
  UpdateHostFieldsInputSchema,
  type AddHostsToListInput,
  type RemoveHostsFromListInput,
  type UpdateHostFieldsInput,
} from './types';

const isOriginOnly = (value: string) => {
  const { pathname, search, hash, username, password } = new URL(value);
  return (pathname === '/' || pathname === '') && !search && !hash && !username && !password;
};

export const ForescoutDex: ConnectorSpec = {
  metadata: {
    id: '.forescout_dex',
    displayName: 'Forescout DEX',
    description: i18n.translate('connectorSpecs.forescoutDex.metadata.description', {
      defaultMessage:
        'Update host properties and add or remove values in Forescout lists through the Forescout Data Exchange (DEX) web service',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'basic_with_tls',
        isRecommended: true,
        defaults: {},
        overrides: {
          meta: {
            username: {
              helpText: i18n.translate('connectorSpecs.forescoutDex.auth.username.helpText', {
                defaultMessage:
                  'The user name of the DEX web service account. The connector signs in as this user name followed by @ and the account name.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate(
                'connectorSpecs.forescoutDex.auth.verificationMode.helpText',
                {
                  defaultMessage:
                    'How to verify the Forescout TLS certificate. For a self-signed or private CA certificate, paste the CA certificate above and keep verification on.',
                }
              ),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      url: z
        .url({ protocol: /^https$/, error: 'Use an https:// URL.' })
        .max(2048)
        .refine(isOriginOnly, {
          message: 'Enter only the protocol, host, and optional port, without a path or query.',
        })
        .describe('Forescout URL')
        .meta({
          widget: 'text',
          placeholder: 'https://forescout.example.com',
          label: i18n.translate('connectorSpecs.forescoutDex.config.url.label', {
            defaultMessage: 'Forescout URL',
          }),
          helpText: i18n.translate('connectorSpecs.forescoutDex.config.url.helpText', {
            defaultMessage:
              'The address of the Forescout Enterprise Manager or standalone appliance that runs the DEX plugin, for example the host name you use for the Forescout Console. Do not include a path.',
          }),
        }),
      accountName: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .describe('DEX web service account name')
        .meta({
          label: i18n.translate('connectorSpecs.forescoutDex.config.accountName.label', {
            defaultMessage: 'Account name',
          }),
          helpText: i18n.translate('connectorSpecs.forescoutDex.config.accountName.helpText', {
            defaultMessage:
              'The DEX web service account name, exactly as it appears in the Forescout Console under Tools, Options, Data Exchange (DEX), CounterACT Web Service, Accounts.',
          }),
        }),
    })
  ),

  validateUrls: {
    fields: ['url'],
  },

  actions: {
    updateHostFields: {
      isTool: false,
      scope: 'destroy',
      description:
        'Set host property values on an endpoint Forescout already manages, identified by IPv4 or MAC address. Policies that read these properties may block or release the endpoint. A list property that does not aggregate values is replaced. Returns the Forescout status code and message.',
      input: UpdateHostFieldsInputSchema,
      handler: async (ctx, input: UpdateHostFieldsInput) => {
        const properties = input.properties ?? [];
        const compositeProperties = input.compositeProperties ?? [];
        const document = buildFsapiRequest(HOSTS_API_VERSION, {
          $: { TYPE: 'update' },
          OPTIONS: { $: { CREATE_NEW_HOST: 'false' } },
          HOST_KEY: { $: { NAME: input.hostKeyType, VALUE: input.hostKey } },
          PROPERTIES: {
            PROPERTY: properties.map(({ name, values }) => ({ $: { NAME: name }, VALUE: values })),
            TABLE_PROPERTY: compositeProperties.map(({ name, rows }) => ({
              $: { NAME: name },
              ROW: rows.map(({ fields }) => ({
                CPROPERTY: fields.map((field) => ({
                  $: { NAME: field.name },
                  CVALUE: field.value,
                })),
              })),
            })),
          },
        });
        const { code, message } = await postFsapi(ctx, 'updateHostFields', HOSTS_PATH, document);
        return {
          code,
          message,
          hostKeyType: input.hostKeyType,
          hostKey: input.hostKey,
          propertyNames: properties.map(({ name }) => name),
          compositePropertyNames: compositeProperties.map(({ name }) => name),
        };
      },
    },

    addHostsToList: {
      isTool: false,
      scope: 'write',
      description:
        'Add values (IP addresses, MAC addresses, user names or other items) to existing Forescout lists. Every value is added to every named list; policies that watch these lists act on the membership, for example to block an endpoint. Returns the Forescout status code and message.',
      input: AddHostsToListInputSchema,
      handler: async (ctx, input: AddHostsToListInput) => {
        const document = buildListRequest('add_list_values', input.lists, input.values);
        const { code, message } = await postFsapi(ctx, 'addHostsToList', LISTS_PATH, document);
        return { code, message, lists: input.lists, valueCount: input.values.length };
      },
    },

    removeHostsFromList: {
      isTool: false,
      scope: 'destroy',
      description:
        'Remove values from existing Forescout lists, for example to take an endpoint off a blocklist. Every value is removed from every named list; at least one value is required, so a whole list is never cleared. Returns the Forescout status code and message.',
      input: RemoveHostsFromListInputSchema,
      handler: async (ctx, input: RemoveHostsFromListInput) => {
        const document = buildListRequest('delete_list_values', input.lists, input.values);
        const { code, message } = await postFsapi(ctx, 'removeHostsFromList', LISTS_PATH, document);
        return { code, message, lists: input.lists, valueCount: input.values.length };
      },
    },
  },

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description:
      'Verifies the URL and the DEX account by sending a list request that names no list, so nothing changes.',
    handler: async (ctx) => {
      const document = buildFsapiRequest(LISTS_API_VERSION, {
        $: { TYPE: 'add_list_values' },
        LISTS: '',
      });
      const { code, message } = await postFsapi(ctx, 'test', LISTS_PATH, document);
      return { code, message };
    },
  },
};
