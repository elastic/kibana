/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { SLO_BURN_RATE_RULE_TYPE_ID } from '@kbn/rule-data-utils';
import { registerAlertContextProvider } from './register_alert_context_provider';

describe('registerAlertContextProvider', () => {
  it('registers the SLO burn rate provider with Nightshift investigations', () => {
    const nightshiftInvestigations = { registerAlertContextProvider: jest.fn() };

    registerAlertContextProvider({
      core: coreMock.createSetup(),
      nightshiftInvestigations,
      logger: loggerMock.create(),
    });

    expect(nightshiftInvestigations.registerAlertContextProvider).toHaveBeenCalledWith(
      expect.objectContaining({ ruleTypeIds: [SLO_BURN_RATE_RULE_TYPE_ID] })
    );
  });

  it('does nothing without Nightshift investigations', () => {
    expect(() =>
      registerAlertContextProvider({
        core: coreMock.createSetup(),
        nightshiftInvestigations: undefined,
        logger: loggerMock.create(),
      })
    ).not.toThrow();
  });
});
