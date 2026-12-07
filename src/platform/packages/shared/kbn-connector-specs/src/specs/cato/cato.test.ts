/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getConnectorSpec } from '../../..';
import { Cato } from './cato';
import { DEFAULT_API_URL } from './client';
import * as queries from './queries';
import {
  ACCOUNT_ID,
  ctx,
  gqlError,
  ok,
  post,
  resetMocksAroundEachTest,
  run,
  sent,
} from './test_helpers';

const documents = (): string[] =>
  Object.values(queries).flatMap((value) => {
    if (typeof value === 'string') return [value];
    const args = ['FQDN', 'IP_RANGE', 'internetFirewall', 'wanFirewall', 'clientConnectivity'];
    return args.flatMap((arg) =>
      ['addValues', 'removeValues', undefined].flatMap((op) => {
        try {
          const doc = (value as (a: string, b?: string) => unknown)(arg, op);
          return typeof doc === 'string' ? [doc] : [];
        } catch {
          return [];
        }
      })
    );
  });

const NOT_TOOLS = [
  'addDestination',
  'addStoryComment',
  'createContainer',
  'isolateHost',
  'listEvents',
  'publishPolicy',
  'quarantineUser',
  'releaseHost',
  'removeDestination',
  'revokeUserSession',
  'unquarantineUser',
];

describe('Cato Networks connector spec', () => {
  resetMocksAroundEachTest();

  it('is registered with its metadata', () => {
    expect(getConnectorSpec('.cato')).toBe(Cato);
    expect(Cato.metadata).toMatchObject({
      id: '.cato',
      displayName: 'Cato Networks',
      minimumLicense: 'enterprise',
    });
    expect([...(Cato.metadata.supportedFeatureIds ?? [])].sort()).toEqual([
      'agentBuilder',
      'workflows',
    ]);
  });

  it('exposes exactly the designed actions', () => {
    expect(Object.keys(Cato.actions).sort()).toEqual([
      'addDestination',
      'addStoryComment',
      'createContainer',
      'getStory',
      'isolateHost',
      'listContainers',
      'listDestinations',
      'listEvents',
      'listFirewallRules',
      'listSites',
      'listStories',
      'lookupUser',
      'publishPolicy',
      'quarantineUser',
      'releaseHost',
      'removeDestination',
      'revokeUserSession',
      'unquarantineUser',
    ]);
  });

  it('keeps every action that changes data, and the large listEvents pages, away from agents', () => {
    const notTools = Object.entries(Cato.actions)
      .filter(([, action]) => action.isTool === false)
      .map(([name]) => name)
      .sort();
    expect(notTools).toEqual(NOT_TOOLS);
    for (const [name, action] of Object.entries(Cato.actions)) {
      expect([name, action.scope]).toEqual([
        name,
        NOT_TOOLS.includes(name) && name !== 'listEvents'
          ? expect.stringMatching(/^(write|destroy)$/)
          : 'read',
      ]);
    }
  });

  it('sends the API key in the x-api-key header', () => {
    expect(Cato.auth?.types).toEqual([
      expect.objectContaining({ type: 'api_key_header', defaults: { headerField: 'x-api-key' } }),
    ]);
  });

  describe('configuration schema', () => {
    const { schema } = Cato;

    it('defaults the API URL', () => {
      expect(schema?.parse({ accountId: ACCOUNT_ID })).toEqual({
        accountId: ACCOUNT_ID,
        apiUrl: DEFAULT_API_URL,
      });
    });

    it.each([
      ['an http URL', { apiUrl: 'http://api.catonetworks.com/api/v1/graphql2' }],
      ['a host outside catonetworks.com', { apiUrl: 'https://api.example.com/graphql' }],
      ['a non-numeric account ID', { accountId: 'abc' }],
      ['an unknown field', { region: 'us' }],
    ])('rejects %s', (_title, change) => {
      expect(schema?.safeParse({ accountId: ACCOUNT_ID, ...change }).success).toBe(false);
    });
  });

  describe('test', () => {
    it('is enabled, so the Test connector button can be used', () => {
      expect(Cato.test?.enabled).toBe(true);
    });

    it('looks up one site of the configured account', async () => {
      post.mockResolvedValueOnce(ok({ entityLookup: { total: 2, items: [] } }));
      await expect(Cato.test?.handler(ctx)).resolves.toEqual({
        message: `Connected to Cato account ${ACCOUNT_ID}`,
      });
      expect(sent(0).variables).toEqual({ accountId: ACCOUNT_ID, search: '', from: 0, limit: 1 });
      expect(sent(0).query).toContain('entityLookup(accountID: $accountId, type: site');
    });

    it('fails on an unknown API key reported with HTTP 200', async () => {
      post.mockResolvedValueOnce(gqlError('The provided API key was not found', 'Code117'));
      await expect(Cato.test?.handler(ctx)).rejects.toThrow(
        'test: The provided API key was not found (Code117)'
      );
    });

    it('fails when the lookup result is missing', async () => {
      post.mockResolvedValueOnce(ok({ entityLookup: null }));
      await expect(Cato.test?.handler(ctx)).rejects.toThrow(
        'test: the Cato API returned no site lookup result'
      );
    });
  });

  describe('GraphQL documents', () => {
    it('use no field aliases, which the gateway rejects on policy queries', () => {
      const docs = documents();
      expect(docs.length).toBeGreaterThan(20);
      for (const doc of docs) {
        // an alias is `name: field` in a selection; arguments sit inside parentheses and are removed first
        expect(doc.replace(/\([^)]*\)/g, '')).not.toMatch(/\b\w+\s*:\s*\w+\s*[{(]/);
      }
    });

    it('write the account argument the way each root field spells it', () => {
      expect(queries.SITE_LOOKUP).toContain('entityLookup(accountID: $accountId');
      expect(queries.STORY_LIST).toContain('xdr(accountID: $accountId)');
      expect(queries.STORY_GET).toContain('xdr(accountID: $accountId)');
      expect(queries.EVENTS_FEED).toContain('eventsFeed(accountIDs: $accountIds');
      expect(queries.CONTAINER_LIST).toContain('container(accountId: $accountId)');
      expect(queries.USER_LIST).toContain('user(accountId: $accountId)');
      expect(queries.policyReadQuery('wanFirewall')).toContain('policy(accountId: $accountId)');
      expect(queries.ADD_STORY_COMMENT).toContain('xdr(accountId: $accountId)');
    });

    it('send the account as a list for the events feed and as a string elsewhere', async () => {
      post.mockResolvedValueOnce(
        ok({ eventsFeed: { marker: 'm', fetchedCount: 0, accounts: [] } })
      );
      await run('listEvents', {});
      expect(sent(0).variables.accountIds).toEqual([ACCOUNT_ID]);
      post.mockResolvedValueOnce(ok({ entityLookup: { total: 0, items: [] } }));
      await run('listSites', {});
      expect(sent(1).variables.accountId).toBe(ACCOUNT_ID);
    });
  });
});
