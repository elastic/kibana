/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createFindingRiskSources } from '../../risk_score/finding_risk_sources';
import { registerAiPolicyRiskSource } from './register_risk_source';

const IDS = ['claude-code-outside-domain', 'launch-outside-domain', 'tool-not-approved'].map(
  (id) => `ai-security-demo-${id}`
);

const setUp = ({
  settingOn,
  alerting = true,
  getRules,
}: {
  settingOn: boolean;
  alerting?: boolean;
  getRules?: jest.Mock;
}) => {
  const sources = createFindingRiskSources();
  const logger = loggingSystemMock.createLogger();
  const rules =
    getRules ??
    jest.fn().mockResolvedValue({
      items: IDS.map((id) => ({ id, created_at: '2026-12-04T10:00:00.000Z' })),
      errors: [],
    });
  registerAiPolicyRiskSource({
    sources,
    logger,
    kibanaVersion: '9.6.0',
    getStartServices: jest.fn().mockResolvedValue([
      {
        savedObjects: {
          createInternalRepository: () => ({
            get: jest.fn().mockResolvedValue({
              attributes: { 'securitySolution:scoreAiPolicyFindings': settingOn },
            }),
          }),
        },
      },
      {
        alertingVTwo: alerting
          ? { getRulesClientWithRequestInSpace: jest.fn().mockResolvedValue({ getRules: rules }) }
          : undefined,
      },
    ]) as never,
  });
  return { sources, logger };
};

describe('the AI security source of risk findings', () => {
  it('offers its three policy rules, each with its creation time, where the setting is on', async () => {
    const { sources } = setUp({ settingOn: true });
    const rules = await sources.getRules({ spaceId: 'demo', request: {} as never });
    expect(rules.map(({ ruleId }) => ruleId)).toEqual(IDS);
    expect(rules[0].createdAt).toBe('2026-12-04T10:00:00.000Z');
  });

  it('offers none where the setting is off, and none, with a warning, where alerting v2 is missing', async () => {
    expect(
      await setUp({ settingOn: false }).sources.getRules({ spaceId: 'demo', request: {} as never })
    ).toEqual([]);
    const missing = setUp({ settingOn: true, alerting: false });
    expect(await missing.sources.getRules({ spaceId: 'demo', request: {} as never })).toEqual([]);
    expect(missing.logger.warn).toHaveBeenCalled();
  });

  it('throws when the rules cannot be read, so the run fails and the space is not read as having no findings', async () => {
    const denied = jest
      .fn()
      .mockResolvedValue({ items: [], errors: [{ error: { code: 'FORBIDDEN' } }] });
    const { sources } = setUp({ settingOn: true, getRules: denied });
    await expect(sources.getRules({ spaceId: 'demo', request: {} as never })).rejects.toThrow(
      'FORBIDDEN'
    );
  });
});
