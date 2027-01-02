/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetBuildAgentParams } from './build_agent_graph';
import type { RuleCreationState } from './state';
import { getBuildAgent, rejectionNode, resolveRejectionRoute } from './build_agent_graph';

const mockCalls: string[] = [];
const mockNode =
  (name: string, update: Partial<RuleCreationState> = {}) =>
  async () => {
    mockCalls.push(name);
    return update;
  };

jest.mock('./sub_graphs/esql_with_tool/esql_query_graph', () => ({
  getEsqlQueryGraphWithTool: async () =>
    mockNode('esql', { rule: { query: 'FROM logs-* | LIMIT 1', language: 'esql', type: 'esql' } }),
}));
jest.mock('./nodes/create_rule_name_and_description', () => ({
  createRuleNameAndDescriptionNode: () => mockNode('nameAndDescription'),
}));
jest.mock('./nodes/get_tags', () => ({ getTagsNode: () => mockNode('tags') }));
jest.mock('./nodes/add_mitre_mappings', () => ({ addMitreMappingsNode: () => mockNode('mitre') }));
jest.mock('./nodes/add_severity_and_risk_score', () => ({
  addSeverityAndRiskScoreNode: () => mockNode('severity'),
}));
jest.mock('./nodes/add_schedule', () => ({ addScheduleNode: () => mockNode('schedule') }));
jest.mock('./nodes/add_rule_metadata', () => ({ addRuleMetadataNode: () => mockNode('metadata') }));
jest.mock('./nodes/terminal_validation', () => ({
  terminalValidationNode: () => mockNode('validation'),
}));

describe('getBuildAgent', () => {
  beforeEach(() => {
    mockCalls.length = 0;
  });

  it('runs the five metadata nodes by default', async () => {
    const graph = await getBuildAgent({} as GetBuildAgentParams);
    await graph.invoke({ userQuery: 'detect UAC bypass' });

    expect(mockCalls).toEqual([
      'esql',
      'nameAndDescription',
      'tags',
      'mitre',
      'severity',
      'schedule',
      'validation',
    ]);
  });

  it('runs one metadata node with combineMetadata', async () => {
    const graph = await getBuildAgent({ combineMetadata: true } as GetBuildAgentParams);
    await graph.invoke({ userQuery: 'detect UAC bypass' });

    expect(mockCalls).toEqual(['esql', 'metadata', 'validation']);
  });
});

const createState = (overrides: Partial<RuleCreationState> = {}): RuleCreationState => ({
  userQuery: 'detect suspicious PowerShell',
  context: undefined,
  rule: {},
  errors: [],
  warnings: [],
  rejectionReason: undefined,
  rejectionMessage: undefined,
  ...overrides,
});

describe('resolveRejectionRoute', () => {
  it('routes to rejection when rejectionReason is set', () => {
    expect(
      resolveRejectionRoute(
        createState({
          rejectionReason: { code: 'INVALID_OUTPUT', message: 'failed validation' },
        })
      )
    ).toBe('rejection');
  });

  it('routes to end when errors are present without a rejection reason', () => {
    expect(
      resolveRejectionRoute(
        createState({
          errors: ['Failed to generate ES|QL query'],
        })
      )
    ).toBe('end');
  });

  it('routes to continue when there are no errors or rejection reason', () => {
    expect(resolveRejectionRoute(createState())).toBe('continue');
  });
});

describe('rejectionNode', () => {
  it('formats INVALID_OUTPUT with schema validation details for terminal validation', async () => {
    const result = await rejectionNode(
      createState({
        rejectionReason: {
          code: 'INVALID_OUTPUT',
          message: 'The assembled rule failed schema validation',
          details: 'severity: Invalid enum value',
        },
      })
    );

    expect(result).toEqual({
      rejectionMessage:
        'I built a rule but it failed validation: severity: Invalid enum value. Please retry or rephrase.',
    });
  });

  it('formats INVALID_OUTPUT without details for name and description rejection', async () => {
    const result = await rejectionNode(
      createState({
        rejectionReason: {
          code: 'INVALID_OUTPUT',
          message: 'Generated rule name or description was empty or invalid after retry',
        },
      })
    );

    expect(result).toEqual({
      rejectionMessage:
        'I built a rule but it failed validation: Generated rule name or description was empty or invalid after retry. Please retry or rephrase.',
    });
  });

  it('formats NO_DATA with the user query', async () => {
    const result = await rejectionNode(
      createState({
        rejectionReason: {
          code: 'NO_DATA',
          message: 'No suitable index was found',
        },
      })
    );

    expect(result).toEqual({
      rejectionMessage:
        'No relevant data found in your indices for "detect suspicious PowerShell". Can you point me to a specific index or data source?',
    });
  });

  it('formats INCOHERENT with a rephrase prompt', async () => {
    const result = await rejectionNode(
      createState({
        rejectionReason: {
          code: 'INCOHERENT',
          message: 'Request did not describe a detectable behavior',
        },
      })
    );

    expect(result).toEqual({
      rejectionMessage: expect.stringContaining('rephrase'),
    });
  });

  it('formats NOT_SECURITY_RELEVANT with a security-focus prompt', async () => {
    const result = await rejectionNode(
      createState({
        rejectionReason: {
          code: 'NOT_SECURITY_RELEVANT',
          message: 'Request is not a security detection scenario',
        },
      })
    );

    expect(result).toEqual({
      rejectionMessage: expect.stringContaining('security'),
    });
  });

  it('returns an empty update when rejectionReason is not set', async () => {
    expect(await rejectionNode(createState())).toEqual({});
  });
});
