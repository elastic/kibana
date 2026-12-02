/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityStoreCRUDClient } from '@kbn/entity-store/server';
import { ruleExecutionLogMock } from '../../../../rule_monitoring/mocks';
import { createAlert } from '../__mocks__/alerts';
import type { EnrichmentFunction } from '../types';
import type { SecurityRuleServices } from '../../../types';
import { ALERT_ENTITY_ID } from '../../../../../../../common/field_maps/field_names';
import { getAiAgentRequesterEuidFromAlert } from '../create_entity_store_risk_enrichment';
import { createV2AiAgentRequesterEnrichments } from './ai_agent_requester';

const defendAlert = (aiAgent: Record<string, unknown>) =>
  createAlert('1', {
    host: { id: 'host-1', name: 'build-server' },
    user: { name: 'ec2-user' },
    process: { name: 'sudo', ai_agent: { is_descendant: true, ...aiAgent } },
  });

const applyAll = (
  event: ReturnType<typeof createAlert>,
  fns: EnrichmentFunction[] = []
): ReturnType<typeof createAlert> => fns.reduce((acc, fn) => fn(acc), event);

describe('the requester of an AI agent alert', () => {
  const logger = ruleExecutionLogMock.forExecutors.create();

  it.each([
    ['claude_code', 'avery@example.org', 'user:avery@example.org@claude_code'],
    ['cursor', 'avery@example.org', 'user:avery@example.org@cursor'],
    ['claude_code', 'Avery.Quinn@Example.ORG', 'user:avery.quinn@example.org@claude_code'],
  ])('is the user ID of the account: %s, %s', (name, email, expected) => {
    expect(getAiAgentRequesterEuidFromAlert(defendAlert({ name, email }))).toBe(expected);
  });

  it.each([
    ['has no email', { name: 'claude_code' }],
    ['is from a tool whose vendor reports no account', { name: 'copilot', email: 'a@example.org' }],
  ])('is nothing when the alert %s', (_, aiAgent) => {
    expect(getAiAgentRequesterEuidFromAlert(defendAlert(aiAgent))).toBeUndefined();
  });

  it('reads the tool and the email from a session summary too, so an alert on a summary reaches the person', () => {
    const summaryAlert = createAlert('s', {
      gen_ai: { agent: { name: 'cursor' } },
      ai_agent_session: { requester_email: 'Avery@Example.org' },
    });
    expect(getAiAgentRequesterEuidFromAlert(summaryAlert)).toBe('user:avery@example.org@cursor');
    expect(
      getAiAgentRequesterEuidFromAlert(createAlert('n', { gen_ai: { agent: { name: 'cursor' } } }))
    ).toBeUndefined();
  });

  it('stamps the alert with the account whether or not the account is in the store, and leaves its OS user alone', async () => {
    const event = defendAlert({ name: 'claude_code', email: 'avery@example.org' });
    const listEntities = jest.fn().mockResolvedValue({ entities: [], fields: [] });
    const result = await createV2AiAgentRequesterEnrichments({
      services: {} as unknown as SecurityRuleServices,
      entityStoreCrudClient: { listEntities } as unknown as EntityStoreCRUDClient,
      logger,
      events: [event],
      spaceId: 'default',
    });
    expect(applyAll(event, result['1'])._source[ALERT_ENTITY_ID]).toEqual([
      'user:avery@example.org@claude_code',
    ]);
  });
});
