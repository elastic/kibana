/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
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

  it('reads with the clients scoped to the request, never the internal user', async () => {
    const nightshiftInvestigations = { registerAlertContextProvider: jest.fn() };
    const core = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    core.getStartServices.mockResolvedValue([coreStart, {}, {}]);
    const soClient = savedObjectsClientMock.create();
    soClient.find.mockResolvedValue({ total: 0, saved_objects: [], page: 1, per_page: 1 });
    coreStart.savedObjects.getScopedClient.mockReturnValue({
      asScopedToNamespace: jest.fn().mockReturnValue(soClient),
    } as never);
    const request = httpServerMock.createKibanaRequest();

    registerAlertContextProvider({
      core,
      nightshiftInvestigations,
      logger: loggerMock.create(),
    });
    const [{ provide }] = nightshiftInvestigations.registerAlertContextProvider.mock.calls[0];
    await provide({
      alert: {
        'slo.id': 'checkout-availability',
        'kibana.alert.start': '2026-12-14T20:00:00.000Z',
      },
      spaceId: 'space-1',
      request,
      signal: new AbortController().signal,
    });

    expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(request);
    expect(coreStart.savedObjects.getScopedClient).toHaveBeenCalledWith(request);
    expect(coreStart.savedObjects.getUnsafeInternalClient).not.toHaveBeenCalled();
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
