/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { waitFor, renderHook } from '@testing-library/react';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { coreMock } from '@kbn/core/public/mocks';
import { expressionsPluginMock } from '@kbn/expressions-plugin/public/mocks';
import { spacesPluginMock } from '@kbn/spaces-plugin/public/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import type { HttpFetchOptionsWithPath } from '@kbn/core/public';
import { ALERTING_V2_RULE_API_PATH } from '@kbn/alerting-v2-constants';
import { registerDataHandler, unregisterDataHandler } from './data_handler';
import { useHasData } from '../../hooks/use_has_data';
import type { HasData, ObservabilityFetchDataPlugins } from '../../typings/fetch_overview_data';
import { HasDataContextProvider } from './has_data_context';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import type { ApmIndicesConfig } from '../../../common/typings';
import { hasUniversalAlertingAlerts } from './has_universal_alerting_alerts';

jest.mock('./has_universal_alerting_alerts', () => ({
  hasUniversalAlertingAlerts: jest.fn(),
}));

const hasUniversalAlertingAlertsMock = jest.mocked(hasUniversalAlertingAlerts);

const sampleAPMIndices = { transaction: 'apm-*' } as ApmIndicesConfig;

const NO_CLASSIC_ALERTS = { hits: { hits: [] } };
const CLASSIC_ALERTS = { hits: { hits: [{ _id: 'alert-1' }] } };

const createForbiddenError = () =>
  Object.assign(new Error('Forbidden'), { response: { status: 403 } });

const core = coreMock.createStart();
core.http.post.mockResolvedValue(NO_CLASSIC_ALERTS);

function wrapper({ children }: React.PropsWithChildren) {
  const history = createMemoryHistory();
  return (
    <KibanaContextProvider services={{ ...core }}>
      <Router history={history}>
        <HasDataContextProvider>{children}</HasDataContextProvider>
      </Router>
    </KibanaContextProvider>
  );
}

function unregisterAll() {
  unregisterDataHandler({ appName: 'apm' });
  unregisterDataHandler({ appName: 'infra_logs' });
  unregisterDataHandler({ appName: 'infra_metrics' });
  unregisterDataHandler({ appName: 'uptime' });
  unregisterDataHandler({ appName: 'ux' });
}

function registerApps<T extends ObservabilityFetchDataPlugins>(
  apps: Array<{ appName: T; hasData: HasData<T> }>
) {
  apps.forEach(({ appName, hasData }) => {
    registerDataHandler({
      appName,
      fetchData: () => ({}) as any,
      hasData,
    });
  });
}

describe('HasDataContextProvider', () => {
  beforeAll(() => {});

  describe('when no plugin has registered', () => {
    it('hasAnyData returns undefined and all apps return undefined', async () => {
      const { result } = renderHook(() => useHasData(), { wrapper });
      expect(result.current).toMatchObject({
        hasDataMap: {},
        hasAnyData: false,
        isAllRequestsComplete: false,
        forceUpdate: expect.any(String),
        onRefreshTimeRange: expect.any(Function),
      });

      await waitFor(() =>
        expect(result.current).toEqual({
          hasDataMap: {
            apm: { hasData: undefined, status: 'success' },
            uptime: { hasData: undefined, status: 'success' },
            infra_logs: { hasData: undefined, status: 'success' },
            infra_metrics: { hasData: undefined, status: 'success' },
            ux: { hasData: undefined, status: 'success' },
            alert: { hasData: false, status: 'success' },
            universal_profiling: { hasData: false, status: 'success' },
          },
          hasAnyData: false,
          isAllRequestsComplete: true,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        })
      );
    });
  });

  describe('when plugins have registered', () => {
    describe('all apps return false', () => {
      beforeAll(() => {
        registerApps([
          { appName: 'apm', hasData: async () => ({ hasData: false }) },
          {
            appName: 'infra_logs',
            hasData: async () => ({ hasData: false, indices: 'test-index' }),
          },
          { appName: 'infra_metrics', hasData: async () => ({ hasData: false }) },
          {
            appName: 'uptime',
            hasData: async () => ({ hasData: false }),
          },
          {
            appName: 'ux',
            hasData: async () => ({ hasData: false }),
          },
        ]);
      });

      afterAll(unregisterAll);

      it('hasAnyData returns false and all apps return false', async () => {
        const { result } = renderHook(() => useHasData(), { wrapper });

        expect(result.current).toEqual({
          hasDataMap: {
            universal_profiling: { hasData: false, status: 'success' },
          },
          hasAnyData: false,
          isAllRequestsComplete: false,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        });

        await waitFor(() =>
          expect(result.current).toEqual({
            hasDataMap: {
              apm: { hasData: false, status: 'success' },
              uptime: {
                hasData: false,
                status: 'success',
              },
              infra_logs: { hasData: false, indices: 'test-index', status: 'success' },
              infra_metrics: { hasData: false, status: 'success' },
              ux: {
                hasData: false,
                status: 'success',
              },
              alert: { hasData: false, status: 'success' },
              universal_profiling: { hasData: false, status: 'success' },
            },
            hasAnyData: false,
            isAllRequestsComplete: true,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          })
        );
      });
    });

    describe('at least one app returns true', () => {
      beforeAll(() => {
        registerApps([
          { appName: 'apm', hasData: async () => ({ hasData: true }) },
          {
            appName: 'infra_logs',
            hasData: async () => ({ hasData: false, indices: 'test-index' }),
          },
          {
            appName: 'infra_metrics',
            hasData: async () => ({ hasData: false, indices: 'metric-*' }),
          },
          {
            appName: 'uptime',
            hasData: async () => ({ hasData: false, indices: 'heartbeat-*, synthetics-*' }),
          },
          {
            appName: 'ux',
            hasData: async () => ({ hasData: false, serviceName: undefined, indices: 'apm-*' }),
          },
        ]);
      });

      afterAll(unregisterAll);

      it('hasAnyData returns true apm returns true and all other apps return false', async () => {
        const { result } = renderHook(() => useHasData(), { wrapper });
        expect(result.current).toEqual({
          hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
          hasAnyData: false,
          isAllRequestsComplete: false,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        });

        await waitFor(() =>
          expect(result.current).toEqual({
            hasDataMap: {
              apm: { hasData: true, status: 'success' },
              uptime: {
                hasData: false,
                indices: 'heartbeat-*, synthetics-*',
                status: 'success',
              },
              infra_logs: { hasData: false, indices: 'test-index', status: 'success' },
              infra_metrics: { hasData: false, indices: 'metric-*', status: 'success' },
              ux: {
                hasData: false,
                indices: 'apm-*',
                status: 'success',
              },
              alert: { hasData: false, status: 'success' },
              universal_profiling: { hasData: false, status: 'success' },
            },
            hasAnyData: true,
            isAllRequestsComplete: true,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          })
        );
      });
    });

    describe('all apps return true', () => {
      beforeAll(() => {
        registerApps([
          { appName: 'apm', hasData: async () => ({ hasData: true }) },
          {
            appName: 'infra_logs',
            hasData: async () => ({ hasData: true, indices: 'test-index' }),
          },
          {
            appName: 'infra_metrics',
            hasData: async () => ({ hasData: true, indices: 'metric-*' }),
          },
          {
            appName: 'uptime',
            hasData: async () => ({ hasData: true, indices: 'heartbeat-*, synthetics-*' }),
          },
          {
            appName: 'ux',
            hasData: async () => ({ hasData: true, serviceName: 'ux', indices: 'apm-*' }),
          },
        ]);
      });

      afterAll(unregisterAll);

      it('hasAnyData returns true and all apps return true', async () => {
        const { result } = renderHook(() => useHasData(), { wrapper });
        expect(result.current).toEqual({
          hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
          hasAnyData: false,
          isAllRequestsComplete: false,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        });

        await waitFor(() =>
          expect(result.current).toEqual({
            hasDataMap: {
              apm: {
                hasData: true,
                status: 'success',
              },
              uptime: {
                hasData: true,
                indices: 'heartbeat-*, synthetics-*',
                status: 'success',
              },
              infra_logs: { hasData: true, indices: 'test-index', status: 'success' },
              infra_metrics: { hasData: true, indices: 'metric-*', status: 'success' },
              ux: {
                hasData: true,
                serviceName: 'ux',
                indices: 'apm-*',
                status: 'success',
              },
              alert: { hasData: false, status: 'success' },
              universal_profiling: { hasData: false, status: 'success' },
            },
            hasAnyData: true,
            isAllRequestsComplete: true,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          })
        );
      });
    });

    describe('only apm is registered', () => {
      describe('when apm returns true', () => {
        beforeAll(() => {
          registerApps([
            { appName: 'apm', hasData: async () => ({ hasData: true, indices: sampleAPMIndices }) },
          ]);
        });

        afterAll(unregisterAll);

        it('hasAnyData returns true, apm returns true and all other apps return undefined', async () => {
          const { result } = renderHook(() => useHasData(), {
            wrapper,
          });
          expect(result.current).toEqual({
            hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
            hasAnyData: false,
            isAllRequestsComplete: false,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          });

          await waitFor(() =>
            expect(result.current).toEqual({
              hasDataMap: {
                apm: { hasData: true, indices: sampleAPMIndices, status: 'success' },
                uptime: { hasData: undefined, status: 'success' },
                infra_logs: { hasData: undefined, status: 'success' },
                infra_metrics: { hasData: undefined, status: 'success' },
                ux: { hasData: undefined, status: 'success' },
                alert: { hasData: false, status: 'success' },
                universal_profiling: { hasData: false, status: 'success' },
              },
              hasAnyData: true,
              isAllRequestsComplete: true,
              forceUpdate: expect.any(String),
              onRefreshTimeRange: expect.any(Function),
            })
          );
        });
      });

      describe('when apm returns false', () => {
        beforeAll(() => {
          registerApps([
            {
              appName: 'apm',
              hasData: async () => ({ indices: sampleAPMIndices, hasData: false }),
            },
          ]);
        });

        afterAll(unregisterAll);

        it('hasAnyData returns false, apm returns false and all other apps return undefined', async () => {
          const { result } = renderHook(() => useHasData(), {
            wrapper,
          });
          expect(result.current).toEqual({
            hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
            hasAnyData: false,
            isAllRequestsComplete: false,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          });

          await waitFor(() =>
            expect(result.current).toEqual({
              hasDataMap: {
                apm: {
                  hasData: false,
                  indices: sampleAPMIndices,
                  status: 'success',
                },
                uptime: { hasData: undefined, status: 'success' },
                infra_logs: { hasData: undefined, status: 'success' },
                infra_metrics: { hasData: undefined, status: 'success' },
                ux: { hasData: undefined, status: 'success' },
                alert: { hasData: false, status: 'success' },
                universal_profiling: { hasData: false, status: 'success' },
              },
              hasAnyData: false,
              isAllRequestsComplete: true,
              forceUpdate: expect.any(String),
              onRefreshTimeRange: expect.any(Function),
            })
          );
        });
      });
    });

    describe('when an app throws an error while fetching', () => {
      beforeAll(() => {
        registerApps([
          {
            appName: 'apm',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
          {
            appName: 'infra_logs',
            hasData: async () => ({ hasData: true, indices: 'test-index' }),
          },
          {
            appName: 'infra_metrics',
            hasData: async () => ({ hasData: true, indices: 'metric-*' }),
          },
          {
            appName: 'uptime',
            hasData: async () => ({ hasData: true, indices: 'heartbeat-*, synthetics-*' }),
          },
          {
            appName: 'ux',
            hasData: async () => ({ hasData: true, serviceName: 'ux', indices: 'apm-*' }),
          },
        ]);
      });

      afterAll(unregisterAll);

      it('hasAnyData returns true, apm is undefined and all other apps return true', async () => {
        const { result } = renderHook(() => useHasData(), { wrapper });
        expect(result.current).toEqual({
          hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
          hasAnyData: false,
          isAllRequestsComplete: false,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        });

        await waitFor(() =>
          expect(result.current).toEqual({
            hasDataMap: {
              apm: { hasData: undefined, status: 'failure' },
              uptime: {
                hasData: true,
                indices: 'heartbeat-*, synthetics-*',
                status: 'success',
              },
              infra_logs: { hasData: true, indices: 'test-index', status: 'success' },
              infra_metrics: { hasData: true, indices: 'metric-*', status: 'success' },
              ux: {
                hasData: true,
                serviceName: 'ux',
                indices: 'apm-*',
                status: 'success',
              },
              alert: { hasData: false, status: 'success' },
              universal_profiling: { hasData: false, status: 'success' },
            },
            hasAnyData: true,
            isAllRequestsComplete: true,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          })
        );
      });
    });

    describe('when all apps throw an error while fetching', () => {
      beforeAll(() => {
        registerApps([
          {
            appName: 'apm',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
          {
            appName: 'infra_logs',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
          {
            appName: 'infra_metrics',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
          {
            appName: 'uptime',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
          {
            appName: 'ux',
            hasData: async () => {
              throw new Error('BOOMMMMM');
            },
          },
        ]);
      });

      afterAll(unregisterAll);

      it('hasAnyData returns false and all apps return undefined', async () => {
        const { result } = renderHook(() => useHasData(), { wrapper });
        expect(result.current).toEqual({
          hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
          hasAnyData: false,
          isAllRequestsComplete: false,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        });

        await waitFor(() =>
          expect(result.current).toEqual({
            hasDataMap: {
              apm: { hasData: undefined, status: 'failure' },
              uptime: { hasData: undefined, status: 'failure' },
              infra_logs: { hasData: undefined, status: 'failure' },
              infra_metrics: { hasData: undefined, status: 'failure' },
              ux: { hasData: undefined, status: 'failure' },
              alert: { hasData: false, status: 'success' },
              universal_profiling: { hasData: false, status: 'success' },
            },
            hasAnyData: false,
            isAllRequestsComplete: true,
            forceUpdate: expect.any(String),
            onRefreshTimeRange: expect.any(Function),
          })
        );
      });
    });
  });

  describe('with alerts', () => {
    beforeAll(() => {
      core.http.get.mockResolvedValue({
        data: [
          { id: 2, consumer: 'apm' },
          { id: 3, consumer: 'uptime' },
        ],
      });
    });

    afterAll(() => {
      core.http.get.mockReset();
    });

    it('returns if alerts are available', async () => {
      const { result } = renderHook(() => useHasData(), { wrapper });
      expect(result.current).toEqual({
        hasDataMap: { universal_profiling: { hasData: false, status: 'success' } },
        hasAnyData: false,
        isAllRequestsComplete: false,
        forceUpdate: expect.any(String),
        onRefreshTimeRange: expect.any(Function),
      });

      await waitFor(() =>
        expect(result.current).toEqual({
          hasDataMap: {
            apm: { hasData: undefined, status: 'success' },
            uptime: { hasData: undefined, status: 'success' },
            infra_logs: { hasData: undefined, status: 'success' },
            infra_metrics: { hasData: undefined, status: 'success' },
            ux: { hasData: undefined, status: 'success' },
            alert: { hasData: true, status: 'success' },
            universal_profiling: { hasData: false, status: 'success' },
          },
          hasAnyData: true,
          isAllRequestsComplete: true,
          forceUpdate: expect.any(String),
          onRefreshTimeRange: expect.any(Function),
        })
      );
    });
  });

  describe('without the rules read privilege', () => {
    beforeEach(() => {
      unregisterAll();
      core.http.get.mockRejectedValue(createForbiddenError());
    });

    afterEach(() => {
      core.http.get.mockReset();
      core.http.post.mockReset();
      core.http.post.mockResolvedValue(NO_CLASSIC_ALERTS);
    });

    it('reports alert data when classic alerts exist', async () => {
      core.http.post.mockResolvedValue(CLASSIC_ALERTS);

      const { result } = renderHook(() => useHasData(), { wrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
      );
      expect(result.current.hasAnyData).toBe(true);
    });

    it('reports no alert data when no classic alerts exist', async () => {
      const { result } = renderHook(() => useHasData(), { wrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
      );
    });

    it('reports no alert data when the alerts request is also forbidden', async () => {
      core.http.post.mockRejectedValue(createForbiddenError());

      const { result } = renderHook(() => useHasData(), { wrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
      );
    });

    it('reports failure when the alerts request fails for another reason', async () => {
      core.http.post.mockRejectedValue(new Error('Boom'));

      const { result } = renderHook(() => useHasData(), { wrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({
          hasData: undefined,
          status: 'failure',
        })
      );
    });
  });

  describe('when universal alerting is enabled', () => {
    const universalCore = coreMock.createStart();

    const isUniversalRulesRequest = (path: string | HttpFetchOptionsWithPath) =>
      (typeof path === 'string' ? path : path.path) === ALERTING_V2_RULE_API_PATH;

    const expressions = expressionsPluginMock.createStartContract();
    const spaces = spacesPluginMock.createStartContract();

    function universalWrapper({ children }: React.PropsWithChildren) {
      const history = createMemoryHistory();
      return (
        <KibanaContextProvider
          services={{
            ...universalCore,
            expressions,
            spaces,
            alertingVTwo: { AlertsProvider: () => null, createAlertingV2HostApp: jest.fn() },
          }}
        >
          <Router history={history}>
            <HasDataContextProvider>{children}</HasDataContextProvider>
          </Router>
        </KibanaContextProvider>
      );
    }

    beforeEach(() => {
      unregisterAll();
      universalCore.settings.globalClient.isDeclared.mockReturnValue(true);
      universalCore.settings.globalClient.get.mockReturnValue(true);
      universalCore.settings.client.get.mockReturnValue(false);
      universalCore.application.capabilities = {
        ...universalCore.application.capabilities,
        alerting_v2_rules: { read: true },
        alerting_v2_alerts: { read: false },
      };
      universalCore.http.post.mockResolvedValue(NO_CLASSIC_ALERTS);
      spaces.getActiveSpace.mockResolvedValue({
        id: asSpaceId('my-space'),
        name: 'My space',
        disabledFeatures: [],
      });
    });

    afterEach(() => {
      universalCore.http.get.mockReset();
      universalCore.http.post.mockReset();
      hasUniversalAlertingAlertsMock.mockReset();
    });

    it('reports alert data from universal rules when no classic rules exist', async () => {
      universalCore.http.get.mockImplementation(async (path) =>
        isUniversalRulesRequest(path) ? { total: 1 } : { data: [] }
      );

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
      );
      expect(result.current.hasAnyData).toBe(true);
    });

    it('reports no alert data when neither classic nor universal rules exist', async () => {
      universalCore.http.get.mockImplementation(async (path) =>
        isUniversalRulesRequest(path) ? { total: 0 } : { data: [] }
      );

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
      );
    });

    it('keeps classic alert data when the universal rules request fails', async () => {
      universalCore.http.get.mockImplementation(async (path) => {
        if (isUniversalRulesRequest(path)) {
          throw new Error('forbidden');
        }
        return { data: [{ id: 1, consumer: 'apm' }] };
      });

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
      );
    });

    it('reports alert data from universal rules when the classic request fails', async () => {
      universalCore.http.get.mockImplementation(async (path) => {
        if (isUniversalRulesRequest(path)) {
          return { total: 1 };
        }
        throw new Error('forbidden');
      });

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
      );
    });

    it('reports failure when no classic rules exist and the universal rules request fails', async () => {
      universalCore.http.get.mockImplementation(async (path) => {
        if (isUniversalRulesRequest(path)) {
          throw new Error('forbidden');
        }
        return { data: [] };
      });

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({
          hasData: undefined,
          status: 'failure',
        })
      );
    });

    it('reports failure when both the classic and universal requests fail', async () => {
      universalCore.http.get.mockImplementation(async () => {
        throw new Error('forbidden');
      });

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({
          hasData: undefined,
          status: 'failure',
        })
      );
    });

    it('still requests universal rules when the space opts into the classic alerts table', async () => {
      universalCore.settings.client.get.mockReturnValue(true);
      universalCore.http.get.mockImplementation(async (path) =>
        isUniversalRulesRequest(path) ? { total: 1 } : { data: [] }
      );

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
      );
    });

    it('does not request universal rules without the rules read capability', async () => {
      universalCore.application.capabilities = {
        ...universalCore.application.capabilities,
        alerting_v2_rules: { read: false },
      };
      universalCore.http.get.mockImplementation(async () => ({ data: [] }));

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
      );
      expect(universalCore.http.get).not.toHaveBeenCalledWith(
        ALERTING_V2_RULE_API_PATH,
        expect.anything()
      );
    });

    it('does not check universal alerts without the alerts read capability', async () => {
      universalCore.http.get.mockImplementation(async (path) =>
        isUniversalRulesRequest(path) ? { total: 0 } : { data: [] }
      );

      const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

      await waitFor(() =>
        expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
      );
      expect(hasUniversalAlertingAlertsMock).not.toHaveBeenCalled();
    });

    describe('with the alerts read capability but not the rules read capability', () => {
      beforeEach(() => {
        universalCore.application.capabilities = {
          ...universalCore.application.capabilities,
          alerting_v2_rules: { read: false },
          alerting_v2_alerts: { read: true },
        };
        universalCore.http.get.mockRejectedValue(createForbiddenError());
      });

      it('reports alert data from universal alerts in the active space', async () => {
        hasUniversalAlertingAlertsMock.mockResolvedValue(true);

        const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

        await waitFor(() =>
          expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
        );
        expect(hasUniversalAlertingAlertsMock).toHaveBeenCalledWith({
          expressions,
          spaceId: 'my-space',
        });
        expect(universalCore.http.get).not.toHaveBeenCalledWith(
          ALERTING_V2_RULE_API_PATH,
          expect.anything()
        );
      });

      it('reports no alert data when neither classic nor universal alerts exist', async () => {
        hasUniversalAlertingAlertsMock.mockResolvedValue(false);

        const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

        await waitFor(() =>
          expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
        );
      });

      it('reports no alert data when the universal alerts query hits a security exception', async () => {
        hasUniversalAlertingAlertsMock.mockRejectedValue(
          Object.assign(new Error('security_exception'), {
            original: Object.assign(new Error('security_exception'), {
              attributes: { error: { type: 'security_exception' } },
            }),
          })
        );

        const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

        await waitFor(() =>
          expect(result.current.hasDataMap.alert).toEqual({ hasData: false, status: 'success' })
        );
      });

      it('reports alert data from classic alerts when the universal alerts query fails', async () => {
        universalCore.http.post.mockResolvedValue(CLASSIC_ALERTS);
        hasUniversalAlertingAlertsMock.mockRejectedValue(new Error('Boom'));

        const { result } = renderHook(() => useHasData(), { wrapper: universalWrapper });

        await waitFor(() =>
          expect(result.current.hasDataMap.alert).toEqual({ hasData: true, status: 'success' })
        );
      });
    });
  });
});
