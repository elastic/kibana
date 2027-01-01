/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { listConnectors } from '../shared/common/find_connector';
import { checkDeclarativeSpec } from './check_declarative_spec';
import * as portConnectorModule from './port_connector';
import { specYaml } from './port_connector';
import type { PortabilityResult } from './port_connectors';
import { portConnectors } from './port_connectors';

const codesOf = (results: PortabilityResult[], connector: string): Record<string, string | null> =>
  Object.fromEntries(
    results.filter((result) => result.connector === connector).map((r) => [r.action, r.code])
  );

describe('portConnectors', () => {
  let results: PortabilityResult[];

  beforeAll(async () => {
    results = await portConnectors({
      connectorIds: [
        'abuseipdb',
        '.slack2',
        'aws_ssm',
        'postgresql',
        'tavily_mcp',
        'rootly',
        'sentry',
      ],
    });
  }, 120_000);

  it('only ports the connectors asked for, with or without the leading dot', () => {
    expect([...new Set(results.map(({ connector }) => connector))].sort()).toEqual([
      '.abuseipdb',
      '.aws_ssm',
      '.postgresql',
      '.rootly',
      '.sentry',
      '.slack2',
      '.tavily_mcp',
    ]);
  });

  it('ports every action of a plain HTTP connector, with its declarative form', () => {
    const abuseipdb = results.filter(({ connector }) => connector === '.abuseipdb');
    expect(abuseipdb).toHaveLength(5);
    for (const result of abuseipdb) {
      expect(result).toMatchObject({ state: 'portable', code: null, reason: null });
      expect(result.yaml).toContain('request:');
    }
  });

  it('says why a Slack action is left out, and ports the rest', () => {
    const codes = codesOf(results, '.slack2');
    expect(codes).toMatchObject({
      listUsers: null,
      whoAmI: null,
      listChannels: 'response_type',
      resolveChannelId: 'pagination',
      sendMessage: 'input_constraint',
      uploadFile: 'chained_requests',
      askQuestion: 'conditional_value',
    });
  });

  it('codes the actions of an AWS connector by what its handler does with the response', () => {
    const codes = Object.values(codesOf(results, '.aws_ssm'));
    expect(codes.filter((code) => code === 'response_type').length).toBeGreaterThan(10);
  });

  it('leaves out a database connector, which has no HTTP client', () => {
    const codes = codesOf(results, '.postgresql');
    // Its read-only SQL check too: a validator alone wouldn't make that action declarative.
    expect(new Set(Object.values(codes))).toEqual(new Set(['database_client']));
  });

  it('leaves out an MCP connector, which talks to an MCP server', () => {
    expect(new Set(Object.values(codesOf(results, '.tavily_mcp')))).toEqual(new Set(['mcp']));
  });

  it('ports an action a handler refuses for some auth types, with its message', () => {
    const [createIncident] = results.filter(({ action }) => action === 'createIncident');
    expect(createIncident).toMatchObject({ state: 'portable', code: 'auth_check_message' });
    expect(createIncident.reason).toContain('needs a connector created with a Rootly API key');
  });

  it('leaves portable and not portable actions with a reason that matches their state', () => {
    for (const { state, code, reason } of results) {
      expect(state === 'not_portable' ? code : true).not.toBeNull();
      expect(code === null ? reason : 'reason').toEqual(code === null ? null : expect.any(String));
    }
  });

  it('gives portable actions YAML that Kibana accepts inside a spec', () => {
    const ported = results.filter(({ connector }) => connector === '.abuseipdb');
    const actions = Object.assign({}, ...ported.map(({ yaml }) => parse(yaml ?? '')));
    const check = checkDeclarativeSpec(
      specYaml({
        schemaVersion: 1,
        id: '.test',
        version: '1.0',
        metadata: {
          displayName: 'Test',
          description: 'Test',
          minimumLicense: 'enterprise',
          supportedFeatureIds: ['workflows'],
        },
        config: { type: 'object', additionalProperties: false, properties: {} },
        auth: { types: ['bearer'] },
        actions,
        test: { request: { method: 'GET', url: 'https://api.abuseipdb.com/api/v2/check' } },
      })
    );
    expect(check).toEqual({ valid: true, actions: ported.map(({ action }) => action) });
  });

  it('says which input checks the declarative form loses', () => {
    const [reportIp] = results.filter(({ action }) => action === 'reportIp');
    expect(reportIp).toMatchObject({
      state: 'portable',
      loosened: expect.arrayContaining(['input.categories: item count']),
    });
  });

  it('says when the declarative form returns other data than the handler', () => {
    const [deleteIssue] = results.filter(({ action }) => action === 'deleteIssue');
    expect(deleteIssue).toMatchObject({ state: 'portable', reshaped: true });
  });

  it('leaves what is lost empty for an action without a declarative form', () => {
    const [postgresql] = results.filter(({ connector }) => connector === '.postgresql');
    expect(postgresql).toMatchObject({ loosened: null, reshaped: null });
  });

  it('counts an action with an auth refusal as not portable when its whole connector is', async () => {
    const rootly = (await listConnectors()).find(
      ({ connector }) => connector.metadata.id === '.rootly'
    );
    if (!rootly) {
      throw new Error('.rootly is not a connector');
    }
    const port = await portConnectorModule.portConnector(rootly.connector);
    expect(port.actions.createIncident.authRefusal).toBeDefined();
    const skipping = jest.spyOn(portConnectorModule, 'portConnector').mockResolvedValue({
      ...port,
      skipped: {
        reason: 'every auth type is one its handlers apply themselves',
        code: 'custom_auth',
      },
    });
    const skipped = await portConnectors({ connectorIds: ['rootly'] });
    skipping.mockRestore();
    const createIncident = skipped.find(({ action }) => action === 'createIncident');
    expect(createIncident).toMatchObject({
      state: 'not_portable',
      code: 'custom_auth',
      loosened: null,
      reshaped: null,
    });
    expect(createIncident).not.toHaveProperty('yaml');
  });

  it('counts a connector whose port failed as not portable', async () => {
    const failing = jest
      .spyOn(portConnectorModule, 'portConnector')
      .mockRejectedValue(new Error('boom'));
    const failed = await portConnectors({ connectorIds: ['abuseipdb'] });
    failing.mockRestore();
    expect(failed).toHaveLength(5);
    for (const result of failed) {
      expect(result).toMatchObject({
        state: 'not_portable',
        code: 'unclassified',
        reason: 'the port failed: boom',
      });
    }
  });
});
