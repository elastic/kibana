/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SandboxConnector } from '../../common/sandbox_connectors';
import { resolveImportConnector, type ImportSource } from './import_connector';

const request = {} as KibanaRequest;
const source: ImportSource = {
  service: 'Rootly',
  nativeTypeId: '.rootly',
  nativeBaseUrl: 'https://api.rootly.com/v1',
  httpNamePattern: /rootly/i,
};
const connector = (id: string, type: string, name = id): SandboxConnector => ({
  id,
  name,
  connector_type_id: type,
  is_preconfigured: false,
});

const setup = (connectors: SandboxConnector[], requestedId?: string) => {
  const executeConnector = jest.fn(async () => ({ status: 'ok' as const, data: {} }));
  const getConnectorSandboxCredentials = jest.fn(async () => ({
    headers: { Authorization: 'Bearer k' },
    hosts: ['api.rootly.com'],
  }));
  const fetchSpy = jest
    .spyOn(global, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify({ data: [] }), { status: 200 }));
  const resolve = () =>
    resolveImportConnector({
      source,
      request,
      requestedId,
      listSandboxConnectors: async () => connectors,
      executeConnector,
      getConnectorSandboxCredentials,
    });
  return { resolve, executeConnector, getConnectorSandboxCredentials, fetchSpy };
};

const call = { method: 'GET' as const, path: '/teams', headers: {} };

describe('resolveImportConnector', () => {
  afterEach(() => jest.restoreAllMocks());

  it('prefers the service own connector type and reads through its credentials', async () => {
    const { resolve, executeConnector, getConnectorSandboxCredentials, fetchSpy } = setup([
      connector('http-rootly', '.http', 'Rootly'),
      connector('native', '.rootly'),
    ]);

    const { connector: picked, execute } = await resolve();
    await execute(call);

    expect(picked.id).toBe('native');
    expect(getConnectorSandboxCredentials).toHaveBeenCalledWith(request, 'native');
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://api.rootly.com/v1/teams');
    expect(executeConnector).not.toHaveBeenCalled();
  });

  it('falls back to an HTTP connector named after the service, run through Actions', async () => {
    const { resolve, executeConnector, getConnectorSandboxCredentials } = setup([
      connector('h', '.http', 'Rootly prod'),
    ]);

    const { connector: picked, execute } = await resolve();
    await execute(call);

    expect(picked.id).toBe('h');
    expect(executeConnector).toHaveBeenCalledWith(request, 'h', call);
    expect(getConnectorSandboxCredentials).not.toHaveBeenCalled();
  });

  it('uses the requested connector, and refuses one of another type', async () => {
    await expect(setup([connector('gh', '.github')], 'gh').resolve()).rejects.toThrow(
      'neither a Rootly nor an HTTP connector'
    );
    await expect(setup([], 'missing').resolve()).rejects.toThrow('was not found');
  });

  it('says how to fix it when there is no connector', async () => {
    await expect(setup([connector('h', '.http', 'acme')]).resolve()).rejects.toThrow(
      'No Rootly connector was found'
    );
  });
});
