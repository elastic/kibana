/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALL_ENTITY_TYPES,
  EntityType,
  FEATURE_FLAGGED_ENTITY_TYPES,
  entitySchema,
  isFeatureFlaggedEntityType,
  type CalculatedEntityIdentity,
} from './entity_schema';
import { getBuiltInEntityDefinition } from './registry';
import { getEuidFromObject } from '../euid/memory';
import { applyFieldEvaluations } from '../euid/field_evaluations';
import { AI_AGENT_CANONICAL_NAMES } from './ai_agent_names';
import { getEuidEsqlEvaluation } from '../euid/esql';

const definition = getBuiltInEntityDefinition('ai_agent');

/** A Defend process event for a Claude Code run, as tagged on the agent's own process. */
const defendEvent = {
  host: { id: '4c4c4544-0042', name: 'laptop-1', os: { type: 'linux' } },
  user: { name: 'alice' },
  process: { ai_agent: { name: 'claude_code', email: 'alice@example.com' } },
};

describe('ai_agent entity definition', () => {
  it('parses against entitySchema', () => {
    expect(() => entitySchema.parse({ ...definition, id: 'ai_agent' })).not.toThrow();
  });

  it('has a display name and a description', () => {
    expect(definition.name).toBe('AI Agent');
    expect(definition.description?.length).toBeGreaterThan(0);
  });

  describe('euid', () => {
    it('is the agent name and the host id', () => {
      expect(getEuidFromObject(definition, defendEvent)).toBe('ai_agent:claude_code@4c4c4544-0042');
    });

    it('accepts flattened documents', () => {
      expect(
        getEuidFromObject(definition, {
          'process.ai_agent.name': 'cursor',
          'host.id': 'h-2',
        })
      ).toBe('ai_agent:cursor@h-2');
    });

    it('does not depend on the signed-in account or the OS user', () => {
      const otherPerson = {
        ...defendEvent,
        user: { name: 'bob' },
        process: { ai_agent: { name: 'claude_code', email: 'bob@example.com' } },
      };

      expect(getEuidFromObject(definition, otherPerson)).toBe(
        getEuidFromObject(definition, defendEvent)
      );
    });

    it.each([
      ['no agent name', { host: { id: 'h-1' } }],
      ['an empty agent name', { host: { id: 'h-1' }, process: { ai_agent: { name: '' } } }],
      [
        'no host id',
        { host: { name: 'laptop-1' }, process: { ai_agent: { name: 'claude_code' } } },
      ],
      ['an empty host id', { host: { id: '' }, process: { ai_agent: { name: 'claude_code' } } }],
    ])('is undefined for a document with %s', (_, doc) => {
      expect(getEuidFromObject(definition, doc)).toBeUndefined();
    });

    it('reads the canonical name and the host id in ES|QL', () => {
      const evaluation = getEuidEsqlEvaluation(definition, 'entity.id');

      expect(evaluation).toContain('ai_agent.name');
      expect(evaluation).toContain('host.id');
      expect(evaluation).toContain('ai_agent:');
    });
  });

  describe('one list of agent names', () => {
    it('maps the telemetry spelling onto the Defend name, so both give one agent', () => {
      const telemetry = {
        service: { name: 'claude-code' },
        host: { id: '4c4c4544-0042' },
        event: { module: 'claude_code' },
      };

      expect(getEuidFromObject(definition, telemetry)).toBe(
        getEuidFromObject(definition, defendEvent)
      );
    });

    it('keeps every Defend name as it is', () => {
      for (const name of AI_AGENT_CANONICAL_NAMES) {
        expect(
          getEuidFromObject(definition, { process: { ai_agent: { name } }, host: { id: 'h' } })
        ).toBe(`ai_agent:${name}@h`);
      }
    });

    it('creates no agent from telemetry that does not name the host', () => {
      expect(
        getEuidFromObject(definition, {
          service: { name: 'claude-code' },
          user: { email: 'test@example.com' },
          event: { module: 'claude_code' },
        })
      ).toBeUndefined();
    });

    it('creates no agent from a service name outside the list', () => {
      expect(
        getEuidFromObject(definition, {
          service: { name: 'claude-code-desktop' },
          host: { id: 'h' },
        })
      ).toBeUndefined();
    });
  });

  describe('sub types', () => {
    // Values below are taken from the integrations' published sample events and pipeline tests.
    it.each([
      [
        'endpoint, from Elastic Defend',
        { ...defendEvent, event: { module: 'endpoint' } },
        'ai_agent:claude_code@4c4c4544-0042',
        'endpoint',
        'local',
      ],
      [
        'saas, a ChatGPT Enterprise custom agent',
        {
          event: { module: 'openai_chatgpt_enterprise' },
          data_stream: { dataset: 'openai_chatgpt_enterprise.custom_agents_log' },
          gen_ai: { agent: { id: 'agent-123', name: 'Sales Ops Agent' } },
        },
        'ai_agent:agent-123@openai',
        'saas',
        'openai',
      ],
      [
        'saas, a Microsoft Agent 365 agent, ignoring the tenant o365 puts in host.id',
        {
          event: { module: 'o365' },
          data_stream: { dataset: 'o365.audit' },
          host: { id: 'b86ab9d4-fcf1-4b11-8a06-7a8f91b47fbd' },
          gen_ai: { agent: { id: '6f1c2b7a-3d4e-4f5a-8b9c-0d1e2f3a4b5c' } },
        },
        'ai_agent:6f1c2b7a-3d4e-4f5a-8b9c-0d1e2f3a4b5c@microsoft_365',
        'saas',
        'microsoft_365',
      ],
      [
        'saas, an Agent Builder agent, scoped by space',
        {
          data_stream: { dataset: 'agent_builder.otel', namespace: 'default' },
          attributes: { gen_ai: { agent: { id: 'elastic-ai-agent', name: 'Elastic AI Agent' } } },
        },
        'ai_agent:elastic-ai-agent@default@elastic_agent_builder',
        'saas',
        'elastic_agent_builder',
      ],
      [
        'cloud, an AgentCore runtime from its application logs',
        {
          event: { module: 'aws' },
          data_stream: { dataset: 'aws_bedrock_agentcore.runtime_application_logs' },
          aws: {
            bedrock_agentcore: {
              resource_arn:
                'arn:aws:bedrock-agentcore:us-east-1:627286350132:runtime/customersupport-3OutfrDDJ2',
            },
          },
        },
        'ai_agent:arn:aws:bedrock-agentcore:us-east-1:627286350132:runtime/customersupport-3OutfrDDJ2',
        'cloud',
        'aws',
      ],
      [
        'cloud, the same kind of runtime from its runtime logs, as a rebuilt ARN',
        {
          event: { module: 'aws' },
          data_stream: { dataset: 'aws_bedrock_agentcore.runtime_logs' },
          cloud: { region: 'us-east-1', account: { id: '111122223333' } },
          aws: {
            bedrock_agentcore: { runtime_logs: { agent_runtime_id: 'imds_lab_agent-Qr5TuVw8Xy' } },
          },
        },
        'ai_agent:arn:aws:bedrock-agentcore:us-east-1:111122223333:runtime/imds_lab_agent-Qr5TuVw8Xy',
        'cloud',
        'aws',
      ],
    ])('%s', (_, doc, expectedEuid, expectedSubType, expectedNamespace) => {
      expect(getEuidFromObject(definition, doc)).toBe(expectedEuid);

      const evaluated = applyFieldEvaluations(
        doc,
        (definition.identityField as CalculatedEntityIdentity).fieldEvaluations ?? []
      );
      expect(evaluated['ai_agent.entity.sub_type']).toBe(expectedSubType);
      expect(evaluated['entity.namespace']).toBe(expectedNamespace);
    });

    it.each([
      [
        'a gen_ai.agent.id from an integration the agent ID is not known to be unique in',
        { event: { module: 'lite_llm' }, gen_ai: { agent: { id: 'agent-123' } } },
      ],
      [
        'the all-zeros agent ID Microsoft 365 records when a person made the call',
        {
          event: { module: 'o365' },
          gen_ai: { agent: { id: '00000000-0000-0000-0000-000000000000' } },
        },
      ],
      [
        'an AgentCore gateway, which is a tool and not an agent',
        {
          event: { module: 'aws' },
          data_stream: { dataset: 'aws_bedrock_agentcore.gateway_application_logs' },
          service: { name: 'customersupport-gw-jwccmpq8xm' },
        },
      ],
      [
        'AgentCore runtime logs without the region and account to rebuild the ARN',
        {
          data_stream: { dataset: 'aws_bedrock_agentcore.runtime_logs' },
          aws: {
            bedrock_agentcore: { runtime_logs: { agent_runtime_id: 'imds_lab_agent-Qr5TuVw8Xy' } },
          },
        },
      ],
      [
        'an Agent Builder span with no agent',
        { data_stream: { dataset: 'agent_builder.otel', namespace: 'default' } },
      ],
    ])('creates no agent from %s', (_, doc) => {
      expect(getEuidFromObject(definition, doc)).toBeUndefined();
    });
  });
});

describe('feature-flagged entity types', () => {
  it('keeps ai_agent out of ALL_ENTITY_TYPES, so no existing type loop or default install sees it', () => {
    expect(ALL_ENTITY_TYPES).not.toContain('ai_agent');
    expect(ALL_ENTITY_TYPES).toEqual(['user', 'host', 'service', 'generic']);
  });

  it('lists every built-in type either as generally available or as feature-flagged', () => {
    expect([...ALL_ENTITY_TYPES, ...FEATURE_FLAGGED_ENTITY_TYPES].sort()).toEqual(
      [...EntityType.options].sort()
    );
  });

  it.each([
    ['ai_agent', true],
    ['user', false],
    ['host', false],
    ['service', false],
    ['generic', false],
  ] as const)('isFeatureFlaggedEntityType(%s) is %s', (type, expected) => {
    expect(isFeatureFlaggedEntityType(type)).toBe(expected);
  });
});
