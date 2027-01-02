/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { InferenceChatModel } from '@kbn/inference-langchain';
import { OutputParserException } from '@langchain/core/output_parsers';
import {
  buildMockMitreEntitySummaryBuckets,
  buildMockMitreTacticSummary,
  buildMockMitreTechniqueSummary,
} from '../../../../../../common/detection_engine/mitre/mitre_entity_builders.mock';
import type { RuleCreationState } from '../state';
import { addRuleMetadataNode } from './add_rule_metadata';

const mockChainInvoke = jest.fn();
const mockResolveBuckets = jest.fn();

jest.mock('./prompts', () => ({
  RULE_METADATA_PROMPT: {
    pipe: jest.fn(() => ({ pipe: jest.fn(() => ({ invoke: mockChainInvoke })) })),
  },
}));
jest.mock('../../utils/get_prebuilt_rules_tags', () => ({
  getPrebuiltRulesTags: jest.fn(async () => ['Domain: Endpoint', 'OS: Windows']),
}));
jest.mock('../../utils/get_custom_rules_tags', () => ({
  getCustomRulesTags: jest.fn(async () => ['Team: SOC']),
}));
jest.mock('../../../mitre/resolve_mitre_buckets', () => ({
  resolveMitreBucketsByFramework: (...args: unknown[]) => mockResolveBuckets(...args),
}));

const buckets = {
  enterprise: buildMockMitreEntitySummaryBuckets({
    tactics: [buildMockMitreTacticSummary({ id: 'TA0004', name: 'Privilege Escalation' })],
    techniques: [
      buildMockMitreTechniqueSummary({
        id: 'T1548',
        name: 'Abuse Elevation Control Mechanism',
        tactic_ids: ['TA0004'],
      }),
    ],
  }),
};

const state = (rule: RuleCreationState['rule'] = { query: 'FROM logs-* | LIMIT 1' }) =>
  ({
    userQuery: 'detect UAC bypass',
    rule,
    errors: [],
    warnings: [],
  }) as unknown as RuleCreationState;

const node = () =>
  addRuleMetadataNode({
    model: {} as InferenceChatModel,
    logger: { debug: jest.fn() } as unknown as Logger,
    savedObjectsClient: {} as SavedObjectsClientContract,
    rulesClient: {} as RulesClient,
  });

const answer = {
  name: 'Fodhelper UAC Bypass',
  description: 'Detects fodhelper.exe started to bypass UAC.',
  tags: ['OS: Windows', 'Invented Tag'],
  tactics: ['TA0004'],
  techniques: [{ id: 'T1548' }],
  severity: 'high',
  risk_score: 75,
  interval: '10m',
  lookback: '2m',
};

describe('addRuleMetadataNode', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveBuckets.mockResolvedValue(buckets);
  });

  it('fills every metadata field from one call, checked like the separate nodes', async () => {
    mockChainInvoke.mockResolvedValue(answer);

    const { rule, warnings } = (await node()(state())) as {
      rule: Record<string, unknown>;
      warnings: string[];
    };

    expect(mockChainInvoke).toHaveBeenCalledTimes(1);
    expect(warnings).toEqual([]);
    expect(rule).toMatchObject({
      name: answer.name,
      description: answer.description,
      tags: ['OS: Windows', 'AI Rule Creation'],
      severity: 'high',
      risk_score: 75,
      interval: '10m',
      from: 'now-12m',
      to: 'now',
    });
    expect(rule.threat).toEqual([
      expect.objectContaining({
        tactic: expect.objectContaining({ id: 'TA0004' }),
        technique: [expect.objectContaining({ id: 'T1548' })],
      }),
    ]);
  });

  it('keeps the default severity and schedule when the model returns unusable values', async () => {
    mockChainInvoke.mockResolvedValue({ ...answer, severity: 'urgent', interval: '' });

    const { rule } = (await node()(state())) as { rule: Record<string, unknown> };

    expect(rule).not.toHaveProperty('severity');
    expect(rule).toMatchObject({ interval: '5m', from: 'now-6m' });
  });

  it('warns and maps nothing when MITRE data is unavailable', async () => {
    mockResolveBuckets.mockResolvedValue({});
    mockChainInvoke.mockResolvedValue(answer);

    const { rule, warnings } = (await node()(state())) as {
      rule: Record<string, unknown>;
      warnings: string[];
    };

    expect(rule.threat).toEqual([]);
    expect(warnings).toEqual(['Failed to add MITRE mappings: MITRE data is unavailable']);
  });

  it.each([
    ['a technique object instead of a list', { techniques: { id: 'T1548' } }],
    [
      'a subtechnique string instead of a list',
      { techniques: [{ id: 'T1548', subtechnique: 'T1548.002' }] },
    ],
    ['a tactic object instead of a list', { tactics: { id: 'TA0004' } }],
  ])('keeps the draft when the MITRE answer has %s', async (_case, mitre) => {
    mockChainInvoke.mockResolvedValue({ ...answer, ...mitre });

    const result = (await node()(state())) as { rule: Record<string, unknown> };

    expect(result).not.toHaveProperty('errors');
    expect(result).not.toHaveProperty('rejectionReason');
    expect(result.rule).toMatchObject({ name: answer.name, threat: expect.any(Array) });
  });

  it('rejects an empty name or description', async () => {
    mockChainInvoke.mockResolvedValue({ ...answer, name: ' ' });

    expect(await node()(state())).toMatchObject({
      rejectionReason: { code: 'INVALID_OUTPUT' },
    });
  });

  it('rejects a JSON null answer', async () => {
    mockChainInvoke.mockResolvedValue(null);

    expect(await node()(state())).toMatchObject({
      rejectionReason: { code: 'INVALID_OUTPUT' },
    });
  });

  it('rejects malformed JSON', async () => {
    mockChainInvoke.mockRejectedValue(new OutputParserException('bad json'));

    expect(await node()(state())).toMatchObject({
      rejectionReason: { code: 'INVALID_OUTPUT' },
    });
  });

  it('fails without a query', async () => {
    expect(await node()(state({}))).toEqual({
      errors: ['Cannot generate rule metadata: ES|QL query is missing'],
    });
  });
});
