/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { StrategyHealth } from '../../../common/health';
import type { AccountScope } from '../../lib/engine/account_scope';
import type { EngineHealthService } from '../../lib/health/engine_health_service';
import type { DetectionAccountService } from '../../lib/service_account/detection_account';
import { StrategyCatalog } from '../../lib/strategies/strategy_catalog';
import { createTestStrategy, TEST_STRATEGY_ID } from '../../test_utils/test_strategy';
import type { EngineRouteContext } from '../engine_route_context';
import { StrategiesRoute } from './strategies_route';

const HEALTH: StrategyHealth = {
  id: TEST_STRATEGY_ID,
  name: 'Test strategy',
  last_run_at: null,
  lag_minutes: null,
  consecutive_failures: 0,
  last_error: null,
  signals_last_hour: 0,
  last_run_notes: [],
};

const createRoute = ({
  spaceId = 'default',
  account,
  getHealth = jest.fn(async () => ({ strategies: [HEALTH] })),
  accountScope,
}: {
  spaceId?: string;
  account: Partial<DetectionAccountService>;
  getHealth?: jest.Mock;
  accountScope?: AccountScope;
}) => {
  const response = httpServerMock.createResponseFactory();
  const logger = loggingSystemMock.createLogger();
  const route = new StrategiesRoute(
    {
      response,
      availability: { isAvailable: async () => true },
      getSpaceId: () => spaceId,
    } as unknown as EngineRouteContext,
    httpServerMock.createKibanaRequest(),
    new StrategyCatalog([createTestStrategy()]),
    { getHealth } as unknown as EngineHealthService,
    account as DetectionAccountService,
    accountScope ??
      ({
        run: async ({ fn }: { fn: (scope: unknown) => unknown }) =>
          fn({ get: () => ({ listManaged: async () => [] }) }),
      } as unknown as AccountScope),
    logger
  );
  return { route, response, logger, getHealth };
};

const strategiesWithoutRules = (reason: string) => ({
  body: {
    rules_unavailable_reason: reason,
    strategies: [expect.objectContaining({ id: TEST_STRATEGY_ID, rules: null, health: HEALTH })],
  },
});

describe('StrategiesRoute', () => {
  // Credentials that can't be minted, an Alerting refusal or too many rules all fail the read.
  it('answers with the strategies and their health when the rules cannot be read', async () => {
    const { route, response, logger } = createRoute({
      account: {
        getDetectionEngineAccountId: async () => 'nightshift_detection',
        asDetectionEngineAccount: async () => {
          throw new Error('Alerting refused the read');
        },
      },
    });

    await route.handle();

    expect(response.ok).toHaveBeenCalledWith(strategiesWithoutRules('unavailable'));
    expect(logger.warn).toHaveBeenCalledWith(
      'Could not read the detection rules of space [default]: Alerting refused the read'
    );
  });

  it('answers with the strategies and their health when the binding lookup fails', async () => {
    const { route, response, getHealth } = createRoute({
      account: {
        getDetectionEngineAccountId: async () => {
          throw new Error('lookup failed');
        },
      },
    });

    await route.handle();

    expect(response.ok).toHaveBeenCalledWith(strategiesWithoutRules('unavailable'));
    expect(getHealth).toHaveBeenCalledWith(expect.objectContaining({ isSetUp: false }));
  });

  // A hard-coded default space would read another space's rules or health.
  it('reads the rules and the health of the requested space', async () => {
    const accountRequest = {};
    const asDetectionEngineAccount = jest.fn(
      async ({ fn }: { fn: (request: unknown) => unknown }) => fn(accountRequest)
    );
    const run = jest.fn(async ({ fn }: { fn: (scope: unknown) => unknown }) =>
      fn({ get: () => ({ listManaged: async () => [] }) })
    );
    const { route, response, getHealth } = createRoute({
      spaceId: 'other',
      account: {
        getDetectionEngineAccountId: async () => 'nightshift_detection',
        asDetectionEngineAccount: asDetectionEngineAccount as never,
      },
      accountScope: { run } as never,
    });

    await route.handle();

    expect(asDetectionEngineAccount).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId: 'other' })
    );
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ spaceId: 'other', accountRequest }));
    expect(getHealth).toHaveBeenCalledWith(expect.objectContaining({ spaceId: 'other' }));
    expect(response.ok).toHaveBeenCalledWith({
      body: expect.not.objectContaining({ rules_unavailable_reason: expect.anything() }),
    });
  });
});
