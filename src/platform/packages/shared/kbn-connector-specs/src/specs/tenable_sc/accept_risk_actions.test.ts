/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  REST,
  inputError,
  mockCtx,
  runAction,
  scHttpError,
  scResponse,
  sentRequests,
} from './test_helpers';

const RULE = { id: '15', hostType: 'ip', plugin: { id: '19506' }, repository: { id: '1' } };

describe('acceptRisk', () => {
  it('creates a rule for IP addresses with numeric ids and the defaults, returning the new rule', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse([RULE])) });
    await expect(
      runAction('acceptRisk', ctx, {
        repositoryId: '1',
        pluginId: '19506',
        hostType: 'ip',
        hostValue: '10.0.0.5,10.0.0.6',
        comments: 'kbn-test',
      })
    ).resolves.toEqual(RULE);

    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'POST',
      url: `${REST}/acceptRiskRule`,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      data: {
        repositories: [{ id: 1 }],
        plugin: { id: 19506 },
        hostType: 'ip',
        hostValue: '10.0.0.5,10.0.0.6',
        port: 'any',
        protocol: 'any',
        comments: 'kbn-test',
        expires: -1,
      },
    });
  });

  it('sends an asset list as an id object and leaves hostValue out for all hosts', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse([RULE])) });
    await expect(
      runAction('acceptRisk', ctx, {
        repositoryId: '1',
        pluginId: '19506',
        hostType: 'asset',
        hostValue: '12',
        port: '443',
        protocol: '6',
        comments: 'accepted',
        expires: 1900000000,
      })
    ).resolves.toEqual(RULE);
    await runAction('acceptRisk', ctx, {
      repositoryId: '1',
      pluginId: '19506',
      hostType: 'all',
      comments: 'accepted',
    });

    const [asset, all] = sentRequests(ctx).map((r) => r.data as Record<string, unknown>);
    expect(asset).toMatchObject({
      hostValue: { id: 12 },
      port: '443',
      protocol: '6',
      expires: 1900000000,
    });
    expect(all).not.toHaveProperty('hostValue');
  });

  it('checks the host scope, port, protocol and justification before any request', () => {
    const base = { repositoryId: '1', pluginId: '19506', comments: 'ok' };
    expect(inputError('acceptRisk', { ...base, hostType: 'all', hostValue: '10.0.0.5' })).toBe(
      'hostValue must be empty for hostType all.'
    );
    expect(inputError('acceptRisk', { ...base, hostType: 'ip' })).toBe(
      'hostValue is required for hostType ip.'
    );
    expect(inputError('acceptRisk', { ...base, hostType: 'asset', hostValue: 'web' })).toBe(
      'hostValue must be an asset list id for hostType asset.'
    );
    expect(
      inputError('acceptRisk', { ...base, hostType: 'asset', hostValue: '1234567890' })
    ).toBeUndefined();
    expect(inputError('acceptRisk', { ...base, hostType: 'asset', hostValue: '12345678901' })).toBe(
      'hostValue must be an asset list id for hostType asset.'
    );
    expect(inputError('acceptRisk', { ...base, hostType: 'all', port: '65536' })).toBe(
      'port must be any or 1 to 65535.'
    );
    expect(inputError('acceptRisk', { ...base, hostType: 'all', port: '65535' })).toBeUndefined();
    expect(inputError('acceptRisk', { ...base, hostType: 'all', protocol: '256' })).toBe(
      'protocol must be any or 1 to 255.'
    );
    expect(inputError('acceptRisk', { ...base, hostType: 'all', comments: '  ' })).toBeDefined();
    expect(inputError('acceptRisk', { ...base, hostType: 'all', repository: '1' })).toBeDefined();
  });

  it('sends a repeated call again, as Security Center creates another rule instead of refusing it', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockResolvedValueOnce(scResponse([RULE]))
        .mockResolvedValueOnce(scResponse([{ ...RULE, id: '16' }])),
    });
    const input = { repositoryId: '1', pluginId: '19506', hostType: 'all', comments: 'x' };
    await expect(runAction('acceptRisk', ctx, input)).resolves.toMatchObject({ id: '15' });
    await expect(runAction('acceptRisk', ctx, input)).resolves.toMatchObject({ id: '16' });
    expect(sentRequests(ctx).map((r) => r.method)).toEqual(['POST', 'POST']);
  });
});

describe('listAcceptRiskRules', () => {
  it('reads one page for a repository and a plugin, counts before the rules', async () => {
    const ctx = mockCtx({
      request: jest.fn().mockResolvedValue(
        scResponse({
          results: [RULE],
          totalRecords: '1',
          returnedRecords: 1,
          startOffset: '10',
          endOffset: '15',
        })
      ),
    });
    const result = await runAction('listAcceptRiskRules', ctx, {
      repositoryId: '1',
      pluginId: '19506',
      limit: 5,
      startOffset: 10,
    });

    expect(Object.keys(result)).toEqual([
      'totalRecords',
      'returnedRecords',
      'startOffset',
      'endOffset',
      'results',
    ]);
    expect(result.results).toEqual([RULE]);
    expect(sentRequests(ctx)[0]).toMatchObject({
      method: 'GET',
      url: `${REST}/acceptRiskRule`,
      params: {
        paginated: 'true',
        startOffset: 10,
        endOffset: 15,
        repositoryIDs: '1',
        pluginID: '19506',
      },
    });
    expect(inputError('listAcceptRiskRules', { repositoryId: '1'.repeat(10) })).toBeUndefined();
    expect(inputError('listAcceptRiskRules', { repositoryId: '1'.repeat(11) })).toMatch(
      /<=10 characters/
    );
  });
});

describe('deleteAcceptRiskRule', () => {
  it('deletes the rule with one request', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse('')) });
    await expect(runAction('deleteAcceptRiskRule', ctx, { ruleId: '15' })).resolves.toEqual({
      ruleId: '15',
    });
    expect(sentRequests(ctx)).toEqual([
      expect.objectContaining({ method: 'DELETE', url: `${REST}/acceptRiskRule/15` }),
    ]);
  });

  it('fails for an unknown rule with the vendor message', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockRejectedValue(scHttpError(403, 145, 'Accept Risk Rule #999 not present.\n')),
    });
    await expect(runAction('deleteAcceptRiskRule', ctx, { ruleId: '999' })).rejects.toThrow(
      'deleteAcceptRiskRule failed (HTTP 403): Accept Risk Rule #999 not present.'
    );
    expect(inputError('deleteAcceptRiskRule', { ruleId: '%2e%2e' })).toBe('ruleId must be digits.');
  });
});

describe('applyAcceptRiskRules', () => {
  it('applies the rules of one repository with one request', async () => {
    const ctx = mockCtx({ request: jest.fn().mockResolvedValue(scResponse('')) });
    await expect(runAction('applyAcceptRiskRules', ctx, { repositoryId: '1' })).resolves.toEqual({
      requested: true,
      repositoryId: '1',
    });
    expect(sentRequests(ctx)).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: `${REST}/acceptRiskRule/apply`,
        data: { repository: { id: 1 } },
      }),
    ]);
  });

  it('fails for a repository the user cannot use with the vendor message', async () => {
    const ctx = mockCtx({
      request: jest
        .fn()
        .mockRejectedValue(
          scHttpError(403, 146, 'User is not allowed to apply rules for Repository #999.\n')
        ),
    });
    await expect(runAction('applyAcceptRiskRules', ctx, { repositoryId: '999' })).rejects.toThrow(
      'applyAcceptRiskRules failed (HTTP 403): User is not allowed to apply rules for Repository #999.'
    );
    expect(inputError('applyAcceptRiskRules', { repositoryId: '1;2' })).toBe(
      'repositoryId must be digits.'
    );
  });

  it('refuses repository 0, which Security Center reads as all repositories', () => {
    for (const repositoryId of ['0', '00']) {
      expect(inputError('applyAcceptRiskRules', { repositoryId })).toBe(
        'repositoryId must be one repository, not 0.'
      );
    }
    expect(inputError('applyAcceptRiskRules', { repositoryId: '10' })).toBeUndefined();
  });
});
