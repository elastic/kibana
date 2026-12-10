/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { AI_POLICIES } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { getPolicyRiskRules, isPolicyRiskOn } from './risk_rules';

describe('policy rules for the risk engine', () => {
  const read = (attributes: Record<string, unknown> | Error) => ({
    get: jest.fn().mockImplementation(async () => {
      if (attributes instanceof Error) throw attributes;
      return { attributes };
    }),
  });

  const logger = { warn: jest.fn() };

  it('is off unless the space turned the setting on, and off when the read fails', async () => {
    const on = (repository: ReturnType<typeof read>) =>
      isPolicyRiskOn({ repository, namespace: 'demo', kibanaVersion: '9.6.0', logger });
    expect(await on(read({ 'securitySolution:scoreAiPolicyFindings': true }))).toBe(true);
    expect(await on(read({}))).toBe(false);
    expect(await on(read(new Error('boom')))).toBe(false);
  });

  it('reads the config object core names, which has no version qualifier', async () => {
    const repository = read({ 'securitySolution:scoreAiPolicyFindings': true });
    const on = await isPolicyRiskOn({
      repository,
      namespace: 'default',
      kibanaVersion: '9.7.0-SNAPSHOT',
      logger,
    });
    expect(on).toBe(true);
    expect(repository.get).toHaveBeenCalledWith('config', '9.7.0', { namespace: undefined });
  });

  it('is off without a warning when the config object is not there, and warns on any other failure', async () => {
    logger.warn.mockClear();
    const off = (error: Error) =>
      isPolicyRiskOn({
        repository: read(error),
        namespace: 'demo',
        kibanaVersion: '9.7.0',
        logger,
      });
    expect(await off(SavedObjectsErrorHelpers.createGenericNotFoundError('config', '9.7.0'))).toBe(
      false
    );
    expect(logger.warn).not.toHaveBeenCalled();
    expect(await off(new Error('boom'))).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('lists every policy rule that exists, each with its creation time', async () => {
    const getRules = jest.fn().mockResolvedValue({
      items: AI_POLICIES.map(({ id }) => ({
        id: `ai-security-demo-${id}`,
        created_at: '2026-12-04T10:00:00.000Z',
      })),
      errors: [],
    });
    const rules = await getPolicyRiskRules({ client: { getRules }, spaceId: 'demo' });
    expect(getRules).toHaveBeenCalledWith(AI_POLICIES.map(({ id }) => `ai-security-demo-${id}`));
    expect(rules).toHaveLength(AI_POLICIES.length);
    expect(rules[0]).toEqual({
      ruleId: expect.stringContaining('ai-security-demo-'),
      createdAt: '2026-12-04T10:00:00.000Z',
    });
  });

  it('leaves out a rule that is not there yet, and throws on any other failure', async () => {
    const missing = {
      getRules: jest.fn().mockResolvedValue({
        items: [],
        errors: [{ error: { code: 'RULE_NOT_FOUND' } }],
      }),
    };
    expect(await getPolicyRiskRules({ client: missing, spaceId: 'demo' })).toEqual([]);
    const denied = {
      getRules: jest
        .fn()
        .mockResolvedValue({ items: [], errors: [{ error: { code: 'FORBIDDEN' } }] }),
    };
    await expect(getPolicyRiskRules({ client: denied, spaceId: 'demo' })).rejects.toThrow(
      'FORBIDDEN'
    );
  });
});
