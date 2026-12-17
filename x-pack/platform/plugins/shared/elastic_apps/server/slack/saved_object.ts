/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsType } from '@kbn/core/server';
import { schema, type TypeOf } from '@kbn/config-schema';
import { RELAY_APP_CONNECTION_SO_TYPE } from '@kbn/elastic-apps-common';

/**
 * A single, deployment-wide connection document. The Slack workspace binding is
 * deployment-level (not per-space), so a fixed id + `agnostic` namespace is used.
 *
 * No secrets are stored here: only the managed API key's id (so it can be invalidated) and the
 * UIAM service-account id, which is an identifier rather than a credential.
 */
export const RELAY_APP_CONNECTION_SO_ID = 'relay-app-connection';

const relayAppConnectionAttributesV1 = schema.object({
  status: schema.oneOf([
    schema.literal('not_connected'),
    schema.literal('oauth_in_progress'),
    schema.literal('connected'),
    schema.literal('error'),
  ]),
  // Id of the managed ES API key minted for the Relay; kept so we can invalidate it
  // on disconnect. The secret itself is never stored (it is handed to the Relay).
  apiKeyId: schema.maybe(schema.oneOf([schema.string(), schema.literal(null)])),
  // Claim id issued at install start; required by the Relay's claim poll
  // (`parseClaimInstallInput` on relay main mandates `claim_id` in the body).
  claimId: schema.maybe(schema.string()),
  // Which external app this connection is for (e.g. 'slack').
  surface: schema.maybe(schema.string()),
  // Relay-side tenant identifier for this binding.
  tenantKey: schema.maybe(schema.oneOf([schema.string(), schema.literal(null)])),
  error: schema.maybe(schema.string()),
  createdBy: schema.maybe(schema.string()),
  createdAt: schema.maybe(schema.string()),
  updatedAt: schema.maybe(schema.string()),
});

const relayAppConnectionAttributesV2 = relayAppConnectionAttributesV1.extends({
  // Workspace name and URL the Relay reported for `tenantKey`, shown to the admin to confirm.
  tenantName: schema.maybe(schema.string()),
  tenantUrl: schema.maybe(schema.string()),
});

const relayAppConnectionAttributesV3 = relayAppConnectionAttributesV2.extends({
  // UIAM service-account id. Not a secret.
  serviceAccountId: schema.maybe(schema.oneOf([schema.string(), schema.literal(null)])),
});

const relayAppConnectionAttributesV4 = relayAppConnectionAttributesV3.extends({
  // A reconnect in progress. The top-level fields keep describing the live connection until it is confirmed.
  pendingInstall: schema.maybe(
    schema.object({
      claimId: schema.maybe(schema.string()),
      apiKeyId: schema.maybe(schema.oneOf([schema.string(), schema.literal(null)])),
      serviceAccountId: schema.maybe(schema.oneOf([schema.string(), schema.literal(null)])),
      tenantKey: schema.maybe(schema.string()),
      tenantName: schema.maybe(schema.string()),
      tenantUrl: schema.maybe(schema.string()),
    })
  ),
});

export type RelayAppConnectionAttributes = TypeOf<typeof relayAppConnectionAttributesV4>;

export type RelayAppPendingInstall = NonNullable<RelayAppConnectionAttributes['pendingInstall']>;

export const getRelayAppConnectionSavedObjectType = (): SavedObjectsType => ({
  name: RELAY_APP_CONNECTION_SO_TYPE,
  hidden: true,
  namespaceType: 'agnostic',
  mappings: {
    dynamic: false,
    properties: {
      status: { type: 'keyword', ignore_above: 1024 },
      apiKeyId: { type: 'keyword', ignore_above: 1024 },
      surface: { type: 'keyword', ignore_above: 1024 },
      tenantKey: { type: 'keyword', ignore_above: 1024 },
    },
  },
  management: {
    importableAndExportable: false,
  },
  modelVersions: {
    '1': {
      changes: [],
      schemas: {
        forwardCompatibility: relayAppConnectionAttributesV1.extends({}, { unknowns: 'ignore' }),
        create: relayAppConnectionAttributesV1,
      },
    },
    '2': {
      changes: [],
      schemas: {
        forwardCompatibility: relayAppConnectionAttributesV2.extends({}, { unknowns: 'ignore' }),
        create: relayAppConnectionAttributesV2,
      },
    },
    '3': {
      changes: [],
      schemas: {
        forwardCompatibility: relayAppConnectionAttributesV3.extends({}, { unknowns: 'ignore' }),
        create: relayAppConnectionAttributesV3,
      },
    },
    '4': {
      changes: [],
      schemas: {
        forwardCompatibility: relayAppConnectionAttributesV4.extends({}, { unknowns: 'ignore' }),
        create: relayAppConnectionAttributesV4,
      },
    },
  },
});
