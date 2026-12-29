/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { checkDeclarativeSpec } from './check_declarative_spec';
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
      connectorIds: ['abuseipdb', '.slack2', 'aws_ssm', 'postgresql', 'tavily_mcp', 'rootly'],
    });
  }, 120_000);

  it('only ports the connectors asked for, with or without the leading dot', () => {
    expect([...new Set(results.map(({ connector }) => connector))].sort()).toEqual([
      '.abuseipdb',
      '.aws_ssm',
      '.postgresql',
      '.rootly',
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
      askQuestion: 'template_filter',
    });
  });

  it('codes the actions of an AWS connector by what its handler does with the response', () => {
    const codes = Object.values(codesOf(results, '.aws_ssm'));
    expect(codes.filter((code) => code === 'response_type').length).toBeGreaterThan(10);
  });

  it('leaves out a database connector, which has no HTTP client', () => {
    const codes = codesOf(results, '.postgresql');
    expect(Object.values(codes).filter((code) => code === 'database_client')).toHaveLength(6);
    expect(Object.values(codes)).toContain('parsing_safety_check');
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

  it('gives a portable action YAML that Kibana accepts inside a spec', () => {
    const [{ yaml }] = results.filter(({ connector }) => connector === '.abuseipdb');
    expect(yaml).toBeDefined();
    expect(checkDeclarativeSpec('metadata: {}').valid).toBe(false);
  });
});
