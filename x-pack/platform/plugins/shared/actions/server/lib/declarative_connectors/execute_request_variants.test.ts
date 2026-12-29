/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionContext } from '@kbn/connector-specs';
import { loadFixture } from './__fixtures__/load_fixture';
import { materializeDeclarativeConnectorSpec } from './materialize_declarative_connector_spec';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';

const BASE = 'https://vendor.example.com';

const setup = () => {
  const request = jest.fn().mockResolvedValue({ status: 200, headers: {}, data: { ok: true } });
  const spec = materializeDeclarativeConnectorSpec(
    parseDeclarativeConnectorSpec(loadFixture('request-variants-1.0.yaml'))
  );
  const run = async (action: string, input: Record<string, unknown>) => {
    const ctx = { client: { request }, config: { baseUrl: BASE } } as unknown as ActionContext;
    return spec.actions[action].handler(ctx, input);
  };
  return { request, run, spec };
};

describe('declarative request variants', () => {
  it('sends the variant whose when matches (Ansible)', async () => {
    const { request, run } = setup();

    await run('listHosts', { inventoryId: 7 });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', url: `${BASE}/api/v2/inventories/7/hosts/` })
    );
  });

  it('sends the default variant when no when matches', async () => {
    const { request, run } = setup();

    await run('listHosts', {});

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'GET', url: `${BASE}/api/v2/hosts/` })
    );
  });

  it('renders the query of the selected variant (OTX)', async () => {
    const { request, run } = setup();

    await run('getPulses', { modifiedSince: '2026-01-01T00:00:00Z' });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${BASE}/api/v1/pulses/subscribed`,
        params: { modified_since: '2026-01-01T00:00:00Z' },
      })
    );
  });

  it('changes the method with the variant (GitLab create vs update)', async () => {
    const { request, run } = setup();

    await run('saveIssue', { projectId: 3, title: 'T' });
    await run('saveIssue', { projectId: 3, issueIid: 9, title: 'T' });

    expect(request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ method: 'POST', url: `${BASE}/api/v4/projects/3/issues` })
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ method: 'PUT', url: `${BASE}/api/v4/projects/3/issues/9` })
    );
  });

  it('prefers the first matching variant (Argo CD)', async () => {
    const { request, run } = setup();

    await run('getApplications', { name: 'web', project: 'p' });
    await run('getApplications', { project: 'p' });
    await run('getApplications', {});

    expect(request.mock.calls.map(([config]) => [config.url, config.params])).toEqual([
      [`${BASE}/api/v1/applications/web`, {}],
      [`${BASE}/api/v1/applications`, { projects: 'p' }],
      [`${BASE}/api/v1/applications`, {}],
    ]);
  });

  it('supports unset', async () => {
    const { request, run } = setup();

    await run('upsertRecord', {});
    await run('upsertRecord', { id: 'a b' });

    expect(request).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ method: 'POST', url: `${BASE}/records` })
    );
    expect(request).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ method: 'PUT', url: `${BASE}/records/a%20b` })
    );
  });

  it('never sends a second request', async () => {
    const { request, run } = setup();

    await run('getApplications', { name: 'web' });

    expect(request).toHaveBeenCalledTimes(1);
  });

  it('keeps the origin rule in every variant', async () => {
    const { request, run } = setup();

    // An input cannot change the host: it is encoded into the path.
    await run('getApplications', { name: '@evil.example.com/x' });
    await run('listHosts', { inventoryId: '@evil.example.com' });

    for (const [{ url }] of request.mock.calls) {
      expect(new URL(url).origin).toBe(BASE);
    }
  });

  it('derives the default scope from the variants', () => {
    const { spec } = setup();

    expect(spec.actions.listHosts.scope).toBe('read');
    expect(spec.actions.saveIssue.scope).toBe('write');
  });
});
