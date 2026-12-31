/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'graphql';
import type { AuthTypeDef } from '../../connector_spec';
import { getSchemaForAuthType } from '../../lib/get_schema_for_auth_type';
import * as queries from './queries';
import { API_URL, ctx, gqlErrors, ok, post, run, sent } from './test_helpers';
import { Wiz } from './wiz';

const authSchema = getSchemaForAuthType(Wiz.auth?.types[0] as AuthTypeDef).schema;
const secrets = (tokenUrl?: string) => ({
  authType: 'oauth_client_credentials',
  clientId: 'client-id',
  clientSecret: 'client-secret',
  ...(tokenUrl ? { tokenUrl } : {}),
});

describe('Wiz connector', () => {
  beforeEach(() => {
    post.mockReset();
  });

  it('ships to Agent Builder and Workflows as a technical preview', () => {
    expect(Wiz.metadata).toMatchObject({
      id: '.wiz',
      displayName: 'Wiz',
      minimumLicense: 'enterprise',
      isTechnicalPreview: true,
      supportedFeatureIds: ['agentBuilder', 'workflows'],
    });
  });

  it('offers only named read actions to agents', () => {
    const names = (isTool: boolean) =>
      Object.entries(Wiz.actions)
        .filter(([, action]) => action.isTool === isTool)
        .map(([name, { scope }]) => `${name}: ${scope}`)
        .sort();
    expect(names(true)).toEqual([
      'getIssue: read',
      'getProjectTeam: read',
      'getResource: read',
      'getThreat: read',
      'listConfigurationFindings: read',
      'listIssues: read',
      'listThreats: read',
      'listVulnerabilityFindings: read',
      'searchResources: read',
    ]);
    expect(names(false)).toEqual([
      'addIssueNote: write',
      'addThreatComment: write',
      'copyResourceToForensics: destroy',
      'rejectIssue: destroy',
      'reopenIssue: destroy',
      'reopenThreat: destroy',
      'rescanResource: write',
      'resolveIssue: destroy',
      'resolveThreat: destroy',
      'runGraphQLQuery: read',
      'setIssueDueDate: destroy',
      'setIssueInProgress: destroy',
      'setThreatInProgress: destroy',
    ]);
  });

  it('holds only valid GraphQL documents', () => {
    const documents = Object.values(queries);
    expect(documents).toHaveLength(14);
    documents.forEach((document) => expect(() => parse(document)).not.toThrow());
  });

  describe('authentication', () => {
    it.each(['https://auth.app.wiz.io/oauth/token', 'https://auth.app.wiz.us/oauth/token'])(
      'requests a token for the Wiz audience from %s',
      (tokenUrl) => {
        expect(authSchema.parse(secrets(tokenUrl))).toMatchObject({
          tokenUrl,
          audience: 'wiz-api',
          tokenEndpointAuthMethod: 'client_secret_post',
        });
      }
    );

    it('has no default token URL, so an edit cannot replace the saved one unnoticed', () => {
      expect(authSchema.safeParse(secrets()).success).toBe(false);
    });

    it('hides the fields that the user does not set', () => {
      expect(authSchema.shape.scope.meta()).toMatchObject({ hidden: true });
      expect(authSchema.shape.audience.meta()).toMatchObject({ hidden: true });
    });

    it.each([
      'http://auth.app.wiz.io/oauth/token',
      'https://auth.app.wiz.io.evil.example/oauth/token',
      'https://auth.app.wiz.io/oauth/token?x=1',
      'https://auth.example.com/oauth/token',
    ])('rejects the token URL %s', (tokenUrl) => {
      expect(authSchema.safeParse(secrets(tokenUrl)).success).toBe(false);
    });
  });

  describe('API endpoint URL', () => {
    it.each([
      'https://api.us1.app.wiz.io/graphql',
      'https://api.eu-2.app.wiz.io/graphql',
      'https://api.us1.app.wiz.us/graphql',
    ])('accepts %s', (apiUrl) => {
      expect(Wiz.schema?.parse({ apiUrl })).toEqual({ apiUrl });
    });

    it.each([
      ['no value', undefined],
      ['http', 'http://api.us1.app.wiz.io/graphql'],
      ['another host', 'https://api.example.com/graphql'],
      ['a look-alike host', 'https://api.us1.app.wiz.io.evil.example/graphql'],
      ['a Wiz name in the user part', 'https://api.us1.app.wiz.io@evil.example/graphql'],
      ['credentials', 'https://user:pw@api.us1.app.wiz.io/graphql'],
      ['a port', 'https://api.us1.app.wiz.io:8443/graphql'],
      ['another path', 'https://api.us1.app.wiz.io/api/graphql'],
      ['a trailing slash', 'https://api.us1.app.wiz.io/graphql/'],
      ['a query string', 'https://api.us1.app.wiz.io/graphql?x=1'],
      ['a fragment', 'https://api.us1.app.wiz.io/graphql#x'],
    ])('rejects %s', (_title, apiUrl) => {
      expect(Wiz.schema?.safeParse({ apiUrl }).success).toBe(false);
    });

    it('has at most 2048 characters', () => {
      const accepted = (length: number) => {
        const rest = 'https://api..app.wiz.io/graphql'.length;
        const apiUrl = `https://api.${'a'.repeat(length - rest)}.app.wiz.io/graphql`;
        return Wiz.schema?.safeParse({ apiUrl }).success;
      };
      expect(accepted(2048)).toBe(true);
      expect(accepted(2049)).toBe(false);
    });
  });

  describe('errors', () => {
    it('throws every message of an HTTP 200 reply with errors[], also next to data', async () => {
      post.mockResolvedValueOnce(gqlErrors(['access denied', 'bad filter'], { issuesV2: null }));
      await expect(run('listIssues', {})).rejects.toThrow('listIssues: access denied; bad filter');
    });

    it.each([401, 429, 500])('lets an HTTP %d through after one request', async (status) => {
      const error = Object.assign(new Error('Request failed'), { response: { status } });
      post.mockRejectedValueOnce(error);
      await expect(run('listIssues', {})).rejects.toBe(error);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('adds the messages of an HTTP 400 reply with errors[] and keeps its status', async () => {
      const message = 'Cannot query field "nope" on type "Query".';
      const response = { status: 400, data: { errors: [{ message }] } };
      post.mockRejectedValueOnce(
        Object.assign(new Error('Request failed with status code 400'), { response })
      );
      await expect(run('runGraphQLQuery', { query: '{ nope { id } }' })).rejects.toMatchObject({
        message: `Request failed with status code 400: ${message}`,
        response,
      });
    });
  });

  describe('test', () => {
    it('is offered in the connector form', () => {
      expect(Wiz.test?.enabled).toBe(true);
    });

    it('reads one issue', async () => {
      post.mockResolvedValueOnce(ok({ issuesV2: { nodes: [] } }));
      await expect(Wiz.test?.handler(ctx)).resolves.toEqual({ message: 'Connected to Wiz' });
      expect(sent()).toEqual({
        url: API_URL,
        query: 'query TestConnection { issuesV2(first: 1) { nodes { id } } }',
        variables: undefined,
      });
    });

    it('fails when the service account cannot read issues', async () => {
      post.mockResolvedValueOnce(gqlErrors(['access denied']));
      await expect(Wiz.test?.handler(ctx)).rejects.toThrow('test: access denied');
    });
  });
});
