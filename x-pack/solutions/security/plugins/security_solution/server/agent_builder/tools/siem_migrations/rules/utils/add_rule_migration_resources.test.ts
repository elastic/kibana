/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { SelfClient } from '../../../../../common/self_client/self_client';
import { addRuleMigrationResources, type ResourceFileInput } from './add_rule_migration_resources';

const watchlistContent = (alias: string): string =>
  JSON.stringify({ properties: { watchlistAlias: alias, rawContent: 'ip\n1.2.3.4' } });

const referenceSetContent = (name: string, values: string[] = ['1.2.3.4']): string =>
  JSON.stringify({ name, data: values.map((value) => ({ value })) });

const MITRE_MAPPINGS = { 'Rule One': { techniques: ['T1110'] } };

const file = (
  kind: ResourceFileInput['kind'],
  fileName: string,
  content: string
): ResourceFileInput => ({ attachmentId: `att-${fileName}`, fileName, kind, content });

const httpError = (status: number, message: string) => ({
  ok: false as const,
  status,
  message,
  body: { message },
});

describe('addRuleMigrationResources', () => {
  const request = httpServerMock.createKibanaRequest();
  let callSelfClient: jest.MockedFunction<SelfClient>;

  beforeEach(() => {
    callSelfClient = jest.fn();
  });

  it('should send all watchlist and reference set files to the resources endpoint in one request', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('watchlist', 'watchlist.json', watchlistContent('BlockedIPs')),
        file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes')),
      ],
      missingNames: new Set(['BlockedIPs']),
    });

    expect(callSelfClient).toHaveBeenCalledTimes(1);
    expect(callSelfClient).toHaveBeenCalledWith(
      request,
      '/internal/siem_migrations/rules/m1/resources',
      {
        method: 'POST',
        body: [
          {
            type: 'watchlist',
            name: 'BlockedIPs',
            content: watchlistContent('BlockedIPs'),
          },
          { type: 'lookup', name: 'Tor Exit Nodes', content: 'value\r\n1.2.3.4' },
        ],
      }
    );
    expect(results).toEqual([
      {
        status: 'added',
        kind: 'watchlist',
        resource_name: 'BlockedIPs',
        matched_missing: true,
      },
      {
        status: 'added',
        kind: 'reference_set',
        resource_name: 'Tor Exit Nodes',
        matched_missing: false,
        empty: false,
      },
    ]);
  });

  it('should split more than 50 resources into requests of 50', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} })
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} });
    const files = Array.from({ length: 51 }, (_, i) =>
      file('reference_set', `rs${i}.json`, referenceSetContent(`rs${i}`))
    );

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files,
      missingNames: undefined,
    });

    expect(callSelfClient).toHaveBeenCalledTimes(2);
    expect(callSelfClient.mock.calls[0][2]?.body).toHaveLength(50);
    expect(callSelfClient.mock.calls[1][2]?.body).toHaveLength(1);
    expect(results).toHaveLength(51);
    expect(results.every((result) => result.status === 'added')).toBe(true);
  });

  it('should fail every file of a batch the route rejects', async () => {
    callSelfClient.mockResolvedValueOnce(
      httpError(400, 'watchlists are only supported for Microsoft Sentinel migrations')
    );

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('watchlist', 'watchlist-a.json', watchlistContent('BlockedIPs')),
        file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes')),
      ],
      missingNames: undefined,
    });

    expect(results).toEqual([
      {
        status: 'failed',
        kind: 'watchlist',
        error: 'watchlists are only supported for Microsoft Sentinel migrations',
      },
      {
        status: 'failed',
        kind: 'reference_set',
        error: 'watchlists are only supported for Microsoft Sentinel migrations',
      },
    ]);
  });

  it('should still upload the valid files when one file cannot be converted', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('watchlist', 'watchlist.json', 'this is not json {'),
        file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes')),
      ],
      missingNames: undefined,
    });

    expect(results[0]).toEqual({
      status: 'failed',
      kind: 'watchlist',
      error: 'Sentinel watchlist must be valid JSON.',
    });
    expect(results[1]).toEqual(expect.objectContaining({ status: 'added', kind: 'reference_set' }));
    expect(callSelfClient).toHaveBeenCalledTimes(1);
    expect(callSelfClient.mock.calls[0][2]?.body).toEqual([
      { type: 'lookup', name: 'Tor Exit Nodes', content: 'value\r\n1.2.3.4' },
    ]);
  });

  it('should report a second file with the same resource name instead of uploading it', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('watchlist', 'watchlist-a.json', watchlistContent('BlockedIPs')),
        file('watchlist', 'watchlist-b.json', watchlistContent('BlockedIPs')),
      ],
      missingNames: undefined,
    });

    expect(results[0]).toEqual(expect.objectContaining({ status: 'added' }));
    expect(results[1]).toEqual({
      status: 'failed',
      kind: 'watchlist',
      error: 'Another file in this upload is also named "BlockedIPs"; only the first is used.',
    });
    expect(callSelfClient).toHaveBeenCalledTimes(1);
    expect(callSelfClient.mock.calls[0][2]?.body).toHaveLength(1);
  });

  it('should flag a reference set whose name is not missing in the migration', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes'))],
      missingNames: new Set(['Some Other Set']),
    });

    expect(results).toEqual([
      expect.objectContaining({
        status: 'added',
        resource_name: 'Tor Exit Nodes',
        matched_missing: false,
      }),
    ]);
  });

  it('should flag a reference set export with no values as empty', async () => {
    callSelfClient.mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [file('reference_set', 'refset.json', referenceSetContent('EmptySet', []))],
      missingNames: new Set(['EmptySet']),
    });

    expect(results).toEqual([
      {
        status: 'added',
        kind: 'reference_set',
        resource_name: 'EmptySet',
        matched_missing: true,
        empty: true,
      },
    ]);
    expect(callSelfClient.mock.calls[0][2]?.body).toEqual([
      { type: 'lookup', name: 'EmptySet', content: '' },
    ]);
  });

  it('should send each MITRE mappings file to the enhance endpoint', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} })
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('mitre_mappings', 'mitre-a.json', JSON.stringify(MITRE_MAPPINGS)),
        file('mitre_mappings', 'mitre-b.json', JSON.stringify({ 'Rule Two': {} })),
      ],
      missingNames: undefined,
    });

    expect(callSelfClient).toHaveBeenCalledTimes(2);
    expect(callSelfClient).toHaveBeenNthCalledWith(
      1,
      request,
      '/internal/siem_migrations/rules/m1/rules/enhance',
      { method: 'POST', body: { vendor: 'qradar', type: 'mitre', data: MITRE_MAPPINGS } }
    );
    expect(callSelfClient).toHaveBeenNthCalledWith(
      2,
      request,
      '/internal/siem_migrations/rules/m1/rules/enhance',
      { method: 'POST', body: { vendor: 'qradar', type: 'mitre', data: { 'Rule Two': {} } } }
    );
    expect(results).toEqual([
      { status: 'added', kind: 'mitre_mappings' },
      { status: 'added', kind: 'mitre_mappings' },
    ]);
  });

  it('should explain a batch that is too large for the resources endpoint', async () => {
    callSelfClient.mockResolvedValueOnce(
      httpError(413, 'Payload content length greater than maximum allowed: 26214400')
    );

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes'))],
      missingNames: undefined,
    });

    expect(results).toEqual([
      {
        status: 'failed',
        kind: 'reference_set',
        error:
          'Payload content length greater than maximum allowed: 26214400' +
          ' These files together exceed the 25 MB the resources endpoint accepts per request; upload them in smaller groups.',
      },
    ]);
  });

  it('should explain a MITRE mappings file that is too large', async () => {
    callSelfClient.mockResolvedValueOnce(
      httpError(413, 'Payload content length greater than maximum allowed: 1048576')
    );

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [file('mitre_mappings', 'mitre.json', JSON.stringify(MITRE_MAPPINGS))],
      missingNames: undefined,
    });

    expect(results).toEqual([
      {
        status: 'failed',
        kind: 'mitre_mappings',
        error:
          'Payload content length greater than maximum allowed: 1048576' +
          ' The MITRE mappings file is larger than the request size the enhance endpoint accepts (server.maxPayload).',
      },
    ]);
  });

  it('should return the results in the order the files were given', async () => {
    callSelfClient
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} })
      .mockResolvedValueOnce({ ok: true, status: 200, body: {} });

    const results = await addRuleMigrationResources({
      callSelfClient,
      request,
      migrationId: 'm1',
      files: [
        file('mitre_mappings', 'mitre.json', JSON.stringify(MITRE_MAPPINGS)),
        file('watchlist', 'watchlist.json', watchlistContent('BlockedIPs')),
        file('reference_set', 'refset.json', referenceSetContent('Tor Exit Nodes')),
      ],
      missingNames: undefined,
    });

    expect(callSelfClient).toHaveBeenNthCalledWith(
      1,
      request,
      '/internal/siem_migrations/rules/m1/resources',
      expect.objectContaining({ method: 'POST' })
    );
    expect(callSelfClient).toHaveBeenNthCalledWith(
      2,
      request,
      '/internal/siem_migrations/rules/m1/rules/enhance',
      expect.objectContaining({ method: 'POST' })
    );
    expect(results.map((result) => [result.status, result.kind])).toEqual([
      ['added', 'mitre_mappings'],
      ['added', 'watchlist'],
      ['added', 'reference_set'],
    ]);
  });
});
