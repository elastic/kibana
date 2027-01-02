/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ConnectorArtifactFacts } from './connector_coverage';
import {
  buildCoverageDocument,
  getAuthTypeFacts,
  getAvailability,
  getDirection,
  getEmulationBlocker,
  getResponseSource,
  getOauthEmulation,
  getRecordedApiTypeActions,
} from './connector_coverage';
import type { VendorApiManifest } from '../../shared/common/manifest';

const spec = (id: string, actions: string[], events: string[] = []): ConnectorSpec =>
  ({
    metadata: { id },
    actions: Object.fromEntries(actions.map((name) => [name, {}])),
    ...(events.length > 0
      ? { events: { definitions: Object.fromEntries(events.map((name) => [name, {}])) } }
      : {}),
  }) as unknown as ConnectorSpec;

const mcpRequest = { method: 'post', path: '/mcp', reason: 'The vendor MCP server' };

interface RecordedManifest {
  /** Source name to format. */
  sources?: Record<string, string>;
  /** Action to the names of the sources its operations belong to. */
  operations?: Record<string, string[]>;
  unmatched?: Record<string, Array<{ method: string; path: string; reason: string }>>;
}

const recorded = ({
  sources = {},
  operations = {},
  unmatched = {},
}: RecordedManifest): VendorApiManifest =>
  ({
    operations: Object.fromEntries(
      Object.entries(operations).map(([action, names]) => [
        action,
        names.map((source) => ({ source, method: 'get', path: `/${action}` })),
      ])
    ),
    unmatched,
    sources: Object.fromEntries(
      Object.entries(sources).map(([name, format]) => [
        name,
        { format, url: 'https://example.com/spec', fetchedAt: '2026-01-01T00:00:00.000Z' },
      ])
    ),
  }) as unknown as VendorApiManifest;

const manifest = (...formats: string[]): VendorApiManifest =>
  recorded({ sources: Object.fromEntries(formats.map((format, index) => [`v${index}`, format])) });

const facts = (overrides: Partial<ConnectorArtifactFacts> = {}): ConnectorArtifactFacts => ({
  authTypes: [{ type: 'bearer', requestsTokens: false }],
  hasFixtures: false,
  hasRecordings: false,
  hasEmulatorResponses: false,
  specDirectory: 'specs/example',
  ...overrides,
});

describe('getDirection', () => {
  it.each([
    ['outbound', spec('.a', ['run'])],
    ['inbound', spec('.b', [], ['pushed'])],
    ['both', spec('.c', ['run'], ['pushed'])],
  ])('reports %s', (direction, connector) => {
    expect(getDirection(connector)).toBe(direction);
  });
});

describe('getRecordedApiTypeActions', () => {
  it('maps Markdown formats to markdown', () => {
    expect(
      getRecordedApiTypeActions(
        recorded({ sources: { v1: 'brave-markdown' }, operations: { search: ['v1'] } })
      )
    ).toEqual({ markdown: 1 });
  });

  it.each([
    'threatq-html',
    'otx-html',
    'abuseipdb-html',
    'duo-html',
    'servicenow-markdown',
    'checkpoint-docgen',
  ])('maps %s to html', (format) => {
    expect(
      getRecordedApiTypeActions(
        recorded({ sources: { v1: format }, operations: { search: ['v1'] } })
      )
    ).toEqual({ html: 1 });
  });

  it("leaves out the connector's test, which isn't an action", () => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { v1: 'openapi' },
          operations: { search: ['v1'], _test: ['v1'] },
          unmatched: { _test: [mcpRequest] },
        })
      )
    ).toEqual({ openapi: 1 });
  });

  it('counts an action once per kind of API, however many operations it calls', () => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { a: 'openapi', b: 'openapi', c: 'swagger' },
          operations: { list: ['a', 'b'], get: ['a'], legacy: ['c'], both: ['a', 'c'] },
        })
      )
    ).toEqual({ openapi: 3, swagger: 2 });
  });

  it('lists a source no action calls with 0', () => {
    expect(
      getRecordedApiTypeActions(recorded({ sources: { a: 'openapi', b: 'graphql' } }))
    ).toEqual({ openapi: 0, graphql: 0 });
  });

  it('counts actions that call an MCP server no source describes under mcp', () => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { v2: 'graphql' },
          operations: { getItem: ['v2'], deleteItem: ['v2'], whoAmI: [], createItem: [] },
          unmatched: { whoAmI: [mcpRequest], createItem: [mcpRequest] },
        })
      )
    ).toEqual({ graphql: 2, mcp: 2 });
  });

  it('counts an action that calls GraphQL and MCP under both', () => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { v2: 'graphql' },
          operations: { mixed: ['v2'] },
          unmatched: { mixed: [mcpRequest] },
        })
      )
    ).toEqual({ graphql: 1, mcp: 1 });
  });

  it.each(['/mcp', '/mcp/', '/api/2.0/mcp/sql'])('reads %s as an MCP server', (path) => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { a: 'openapi' },
          unmatched: { callTool: [{ ...mcpRequest, path }] },
        })
      )
    ).toEqual({ openapi: 0, mcp: 1 });
  });

  it('keeps mcp once when the source is already MCP', () => {
    expect(
      getRecordedApiTypeActions(
        recorded({
          sources: { tools: 'mcp' },
          operations: { callTool: ['tools'] },
          unmatched: { callTool: [mcpRequest] },
        })
      )
    ).toEqual({ mcp: 1 });
  });

  it('ignores unmatched requests to other endpoints', () => {
    const request = { method: 'get', path: '/v1/mcpx', reason: 'The spec omits it' };

    expect(
      getRecordedApiTypeActions(
        recorded({ sources: { a: 'openapi' }, unmatched: { list: [request] } })
      )
    ).toEqual({ openapi: 0 });
  });

  it('reports other for a manifest without sources', () => {
    expect(getRecordedApiTypeActions(recorded({}))).toEqual({ other: 0 });
  });
});

describe('buildCoverageDocument', () => {
  it('marks a recorded connector as emulated and drift protected', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.drive', ['list']),
        manifest: manifest('discovery'),
        facts: facts(),
      })
    ).toMatchObject({
      connector_id: '.drive',
      direction: 'outbound',
      api_types: ['discovery'],
      emulated: true,
      drift_protection: 'full',
    });
  });

  it('marks a connector with only captured sources as captured_only', () => {
    const captured = recorded({ sources: { v0: 'mcp' } });
    Object.values(captured.sources).forEach((source) => {
      (source as { captured?: true }).captured = true;
    });

    expect(
      buildCoverageDocument({ spec: spec('.box', ['list']), manifest: captured, facts: facts() })
    ).toMatchObject({
      emulated: true,
      drift_checkable: true,
      drift_protection: 'captured_only',
    });
  });

  it('counts a connector as drift protected when one of its sources is fetched', () => {
    const mixed = recorded({ sources: { v0: 'mcp', v1: 'openapi' } });
    (mixed.sources.v0 as { captured?: true }).captured = true;

    expect(
      buildCoverageDocument({ spec: spec('.box', ['list']), manifest: mixed, facts: facts() })
    ).toMatchObject({ drift_protection: 'full' });
  });

  it('takes the API type, category and reason of a permanent exemption', () => {
    const document = buildCoverageDocument({
      spec: spec('.sql', ['query']),
      exemption: {
        category: 'permanent',
        apiType: 'database',
        reason: 'Talks to the database through a driver',
      },
      facts: facts(),
    });

    expect(document).toMatchObject({
      connector_id: '.sql',
      direction: 'outbound',
      api_types: ['database'],
      api_type_actions: { database: 1 },
      emulated: false,
      drift_protection: 'none',
      exemption_reason: 'Talks to the database through a driver',
      exemption_category: 'permanent',
    });
    expect(document).not.toHaveProperty('exemption_blocked_by');
  });

  it('takes the API type from the exemption, not from its reason', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.box', ['search', 'download']),
        exemption: {
          category: 'temporary',
          blockedBy: 303330,
          apiType: 'mcp',
          reason: 'Talks to the vendor through a driver of its own',
        },
        facts: facts(),
      })
    ).toMatchObject({
      api_types: ['mcp'],
      api_type_actions: { mcp: 2 },
      exemption_category: 'temporary',
      exemption_blocked_by: 303330,
    });
  });

  it('marks a connector that is neither recorded nor exempt as unexplained', () => {
    expect(
      buildCoverageDocument({ spec: spec('.threatq', ['search']), facts: facts() })
    ).toMatchObject({
      connector_id: '.threatq',
      direction: 'outbound',
      api_types: ['unexplained'],
      emulated: false,
      drift_protection: 'none',
    });
  });
});

const oauth = { type: 'oauth_authorization_code', requestsTokens: true };
const gcp = { type: 'gcp_service_account', requestsTokens: true };
const staticCredential = (type: string) => ({ type, requestsTokens: false });

describe('getAuthTypeFacts', () => {
  it('reads string and object auth types, and whether each declares its token requests', () => {
    expect(
      getAuthTypeFacts({
        auth: {
          types: [
            'bearer',
            { type: 'oauth_authorization_code', defaults: { tokenUrl: 'https://a/token' } },
            { type: 'gcp_service_account', defaults: {} },
            'ears',
          ],
        },
      } as unknown as ConnectorSpec)
    ).toEqual([
      { type: 'bearer', requestsTokens: false },
      { type: 'oauth_authorization_code', requestsTokens: true },
      { type: 'gcp_service_account', requestsTokens: true },
      { type: 'ears', requestsTokens: false },
    ]);
  });

  it('returns nothing for a spec without auth', () => {
    expect(getAuthTypeFacts({} as unknown as ConnectorSpec)).toEqual([]);
  });
});

describe('getOauthEmulation', () => {
  it.each([
    ['not_oauth', true, [staticCredential('bearer')]],
    ['served', true, [oauth]],
    ['served', true, [gcp]],
    ['served', true, [staticCredential('bearer'), oauth]],
    ['no_vendor_spec', false, [oauth]],
  ])('reports %s', (expected, emulated, authTypes) => {
    expect(getOauthEmulation({ emulated, facts: { authTypes } })).toBe(expected);
  });
});

describe('getEmulationBlocker', () => {
  it.each([
    ['no_vendor_spec', false, [staticCredential('bearer')]],
    ['none', true, [staticCredential('bearer')]],
    ['none', true, [oauth]],
    ['none', true, [gcp]],
    ['none', true, []],
    ['none', true, [staticCredential('ears'), oauth]],
    ['unchecked_auth', true, [staticCredential('ears')]],
    ['none', true, [staticCredential('aws_credentials')]],
    ['none', true, [staticCredential('azure_shared_key')]],
    ['none', true, [staticCredential('duo_hmac')]],
    ['none', true, [staticCredential('cortex_xdr_advanced_key')]],
    ['unchecked_auth', true, [staticCredential('aws_iam_role')]],
  ])('reports %s', (expected, emulated, authTypes) => {
    expect(getEmulationBlocker({ emulated, facts: { authTypes } })).toBe(expected);
  });
});

describe('getResponseSource', () => {
  const sources = (overrides: Partial<Parameters<typeof getResponseSource>[0]> = {}) => ({
    emulated: true,
    hasFixtures: false,
    hasRecordings: false,
    hasEmulatorResponses: false,
    ...overrides,
  });

  it.each([
    ['recordings', sources({ hasFixtures: true, hasRecordings: true, hasEmulatorResponses: true })],
    ['emulator_responses', sources({ hasFixtures: true, hasEmulatorResponses: true })],
    ['fixtures', sources({ hasFixtures: true })],
    ['generated', sources()],
    ['none', sources({ emulated: false })],
  ])('reports %s', (expected, input) => {
    expect(getResponseSource(input)).toBe(expected);
  });
});

describe('buildCoverageDocument facts', () => {
  it('describes an emulatable connector with realistic emulators', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.figma', ['getMe']),
        manifest: manifest('openapi'),
        facts: facts({
          authTypes: [oauth, staticCredential('api_key_header')],
          hasFixtures: true,
          hasEmulatorResponses: true,
        }),
      })
    ).toEqual({
      connector_id: '.figma',
      direction: 'outbound',
      auth_methods: ['oauth_authorization_code', 'api_key_header'],
      auth_summary: 'oauth_authorization_code, api_key_header',
      emulatable: true,
      emulation_blocker: 'none',
      supported_features: [],
      available_in_workflows: false,
      available_in_agent_builder: false,
      availability: 'neither',
      total_actions: 1,
      tool_actions: 0,
      oauth_emulation: 'served',
      drift_checkable: true,
      response_source: 'emulator_responses',
      realistic_responses: true,
      spec_directory: 'specs/example',
      api_types: ['openapi'],
      api_type_actions: { openapi: 0 },
      emulated: true,
      drift_protection: 'full',
    });
  });

  it('does not count hand-written fixtures as realistic emulators', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.shodan', ['host']),
        manifest: manifest('openapi'),
        facts: facts({ hasFixtures: true }),
      })
    ).toMatchObject({ response_source: 'fixtures', realistic_responses: false });
  });

  it('explains why an exempt connector is not emulatable', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.salesforce', ['query']),
        exemption: {
          category: 'temporary',
          blockedBy: 303330,
          apiType: 'no_public_spec',
          reason: 'No static, vendor-published OpenAPI',
        },
        facts: facts({ authTypes: [oauth] }),
      })
    ).toMatchObject({
      emulatable: false,
      emulation_blocker: 'no_vendor_spec',
      oauth_emulation: 'no_vendor_spec',
      drift_checkable: false,
      response_source: 'none',
      realistic_responses: false,
    });
  });
});

describe('getAvailability', () => {
  const withFeatures = (features: string[], actions: Record<string, { isTool?: boolean }> = {}) =>
    ({
      metadata: { id: '.x', supportedFeatureIds: features },
      actions,
    }) as unknown as ConnectorSpec;

  it.each([
    ['both', ['workflows', 'agentBuilder', 'contextEngine']],
    ['both', ['agentBuilder', 'workflows']],
    ['workflows_only', ['workflows']],
    ['agent_builder_only', ['agentBuilder']],
    ['neither', ['alerting']],
    ['neither', []],
  ])('reports %s for %j', (availability, features) => {
    expect(getAvailability(withFeatures(features))).toMatchObject({
      availability,
      available_in_workflows: features.includes('workflows'),
      available_in_agent_builder: features.includes('agentBuilder'),
      supported_features: features,
    });
  });

  it('counts the actions an agent may call as tools', () => {
    expect(
      getAvailability(
        withFeatures(['agentBuilder'], {
          a: { isTool: true },
          b: {},
          c: { isTool: false },
          d: { isTool: true },
        })
      ).tool_actions
    ).toBe(2);
  });

  it('is part of every document', () => {
    expect(
      buildCoverageDocument({
        spec: withFeatures(['workflows', 'agentBuilder'], { a: { isTool: true } }),
        manifest: manifest('openapi'),
        facts: facts(),
      })
    ).toMatchObject({ availability: 'both', tool_actions: 1 });
  });

  it('counts every action a connector declares, tool or not', () => {
    expect(
      getAvailability(withFeatures([], { a: { isTool: true }, b: {}, c: { isTool: false } }))
        .total_actions
    ).toBe(3);
  });

  it('counts actions a recorded manifest does not map, which api_type_actions misses', () => {
    expect(
      buildCoverageDocument({
        spec: spec('.figma', ['getMe', 'getFile']),
        manifest: manifest('openapi'),
        facts: facts(),
      })
    ).toMatchObject({ total_actions: 2, api_type_actions: { openapi: 0 } });
  });
});
