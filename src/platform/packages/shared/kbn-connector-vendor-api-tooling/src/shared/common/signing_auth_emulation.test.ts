/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { webcrypto } from 'crypto';
import axios from 'axios';
import { loggerMock } from '@kbn/logging-mocks';
import { getSchemaForAuthType } from '@kbn/connector-specs';
import type { ActionContext, AuthContext, ConnectorSpec } from '@kbn/connector-specs';
import type { Emulator } from '../../emulator/fetch/emulator_types';
import type { CombinedEmulator } from '../../emulator/fetch/combine_emulators';
import { combineEmulators, emulatorCredential } from '../../emulator/fetch/combine_emulators';
import { createEmulatorFetch } from '../../emulator/fetch/create_emulator_fetch';
import { sampleAuthSecrets } from '../../record_connectors/contract/sample_auth_secrets';
import { loadVendorSpecs } from '../spec/load_vendor_specs';
import { findAuthTypeSpec } from './auth_type_specs';
import { connectorOAuthEndpoints } from './connector_oauth_endpoints';
import { listConnectors } from './find_connector';
import { SIGNING_AUTH_TYPES } from './signing_auth_types';
import { offlineFetch, SILENT_LOG } from './vendor_api_files';

// The jsdom environment has no Web Crypto, which the signing auth types use.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

interface SigningCase {
  /** The connector's `metadata.id`, and the name its emulator is served under. */
  readonly connector: string;
  readonly name: string;
  readonly authType: string;
  /** The connector's config, with the credential in it where the host comes from there. */
  readonly config: (credential: string) => Record<string, unknown>;
  /** The secrets the credential goes in, as a user would enter them. */
  readonly secrets: (credential: string) => Record<string, unknown>;
  /** A read action that takes no input. */
  readonly action: string;
}

// One connector per signing auth type, each running a read action as Kibana would. Its host is
// the vendor's (AWS) or comes from its config (an Azure account, a Duo or Cortex XDR tenant), which
// only the credential routes. Duo signs in the connector's handler, the others in the auth type.
const CASES: readonly SigningCase[] = [
  {
    connector: '.aws_lambda',
    name: 'aws_lambda',
    authType: 'aws_credentials',
    config: () => ({ region: 'us-east-1' }),
    secrets: (credential) => ({ accessKeyId: credential }),
    action: 'listFunctions',
  },
  {
    connector: '.azure-blob',
    name: 'azure-blob',
    authType: 'azure_shared_key',
    config: (credential) => ({ accountUrl: `https://${credential}.blob.core.windows.net` }),
    secrets: (credential) => ({ accountName: credential }),
    action: 'listContainers',
  },
  {
    connector: '.cisco_duo',
    name: 'cisco_duo',
    authType: 'duo_hmac',
    config: () => ({ apiUrl: 'https://api-12345678.duosecurity.com' }),
    secrets: (credential) => ({ integrationKey: credential }),
    action: 'listUsers',
  },
  {
    connector: '.cortex_xdr',
    name: 'cortex_xdr',
    authType: 'cortex_xdr_advanced_key',
    config: () => ({ apiUrl: 'https://api-mytenant.xdr.us.paloaltonetworks.com' }),
    secrets: (credential) => ({ apiKeyId: credential }),
    action: 'getEndpoints',
  },
];

const AUTH_CONTEXT: AuthContext = {
  getCustomHostSettings: () => undefined,
  getToken: async () => {
    throw new Error('A signing auth type requests no token');
  },
  logger: loggerMock.create(),
  sslSettings: {},
};

describe('signing auth types', () => {
  const emulators: Record<string, Emulator> = {};
  const connectors: Record<string, ConnectorSpec> = {};
  let combined: CombinedEmulator;

  beforeAll(async () => {
    const found = await listConnectors();
    for (const { connector: id, name } of CASES) {
      const connector = found.find(({ connector: { metadata } }) => metadata.id === id);
      if (!connector) {
        throw new Error(`No connector ${id}`);
      }
      const { specs, pagination } = await loadVendorSpecs({
        directory: connector.directory,
        fetchText: offlineFetch('the test uses the committed snapshots'),
        log: SILENT_LOG,
      });
      connectors[name] = connector.connector;
      emulators[name] = createEmulatorFetch({
        specs,
        pagination,
        oauth: connectorOAuthEndpoints(connector.connector),
      });
    }
    combined = combineEmulators(emulators);
  }, 600_000);

  it('are each covered by a case', () => {
    expect(CASES.map(({ authType }) => authType).sort()).toEqual([...SIGNING_AUTH_TYPES].sort());
  });

  beforeEach(() => {
    combined.reset();
  });

  it.each(CASES.map((signingCase) => [signingCase.authType, signingCase] as const))(
    "%s: the emulator answers a request signed for it, from its connector's emulator",
    async (_authType, { name, authType, config, secrets, action }) => {
      const credential = emulatorCredential(name);
      const authTypeSpec = findAuthTypeSpec(authType);
      if (!authTypeSpec) {
        throw new Error(`No auth type ${authType}`);
      }
      const client = axios.create({ adapter: 'fetch', env: { fetch: combined.fetch } });
      const authSecrets = sampleAuthSecrets(getSchemaForAuthType(authType).schema, {
        authType,
        ...secrets(credential),
      });
      // As Kibana does, for the headers a connector sends with every request, such as Azure's version.
      for (const [header, value] of Object.entries(connectors[name].auth?.headers ?? {})) {
        client.defaults.headers.common[header] = value;
      }
      await authTypeSpec.configure(AUTH_CONTEXT, client, authSecrets);
      const ctx: ActionContext = {
        client,
        config: config(credential),
        secrets: authSecrets,
        log: loggerMock.create(),
        getClient: async () => {
          throw new Error('No client types in this test');
        },
      };
      const { input, handler } = connectors[name].actions[action];

      // The handler throws if the emulator answers with an error status.
      await handler(ctx, await input.parseAsync({}));

      expect(
        Object.entries(emulators)
          .filter(([, emulator]) => emulator.calls.length > 0)
          .map(([served, emulator]) => [served, emulator.calls.map(({ status }) => status)])
      ).toEqual([[name, [200]]]);
    }
  );
});
