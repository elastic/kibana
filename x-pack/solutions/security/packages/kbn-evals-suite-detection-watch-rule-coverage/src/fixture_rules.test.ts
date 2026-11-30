/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolingLog } from '@kbn/tooling-log';
import { FIXTURE_RULES } from '../datasets/verdicts';
import { installFixtureRules } from './fixture_rules';

describe('installFixtureRules', () => {
  const log = new ToolingLog();

  it('rolls back both created rules and the last attempted rule if setup fails', async () => {
    const rules = FIXTURE_RULES.slice(0, 3);
    const failure = new Error('rule create request timed out');
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(failure)
      .mockResolvedValue({});

    await expect(installFixtureRules({ fetch, log, rules })).rejects.toBe(failure);
    expect(fetch.mock.calls.slice(5).map(([, options]) => options)).toEqual(
      rules.slice(0, 2).map(({ ruleId }) =>
        expect.objectContaining({
          method: 'DELETE',
          query: { rule_id: ruleId },
        })
      )
    );
  });
});
