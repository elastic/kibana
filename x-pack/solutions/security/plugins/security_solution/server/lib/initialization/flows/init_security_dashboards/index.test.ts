/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import {
  INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS,
  INITIALIZATION_FLOW_STATUS_READY,
} from '../../../../../common/api/initialization';
import { DEFAULT_INDEX_KEY, DEFAULT_THREAT_INDEX_KEY } from '../../../../../common/constants';
import { installSecurityDashboards } from '../../../managed_dashboards/install_security_dashboards';
import type { InitializationFlowContext } from '../../types';
import { initSecurityDashboardsFlow } from '.';

jest.mock('../../../managed_dashboards/install_security_dashboards', () => ({
  installSecurityDashboards: jest.fn(),
}));

const installSecurityDashboardsMock = installSecurityDashboards as jest.MockedFunction<
  typeof installSecurityDashboards
>;

const uiSettings: Record<string, string[]> = {
  [DEFAULT_INDEX_KEY]: ['logs-*'],
  [DEFAULT_THREAT_INDEX_KEY]: ['logs-ti_*'],
};

const createContext = ({
  nativeDashboardsEnabled = true,
  detectionsEnabled = true,
}: { nativeDashboardsEnabled?: boolean; detectionsEnabled?: boolean } = {}) => {
  const importer = { import: jest.fn() };
  const isEnabled = jest.fn(() => detectionsEnabled);
  const context = {
    requestHandlerContext: {
      core: Promise.resolve({
        uiSettings: { client: { get: jest.fn(async (key: string) => uiSettings[key]) } },
      }),
      securitySolution: Promise.resolve({
        getConfig: () => ({ experimentalFeatures: { nativeDashboardsEnabled } }),
        getSpaceId: () => 'my-space',
        getInternalSavedObjectsImporter: () => importer,
        getProductFeatureService: () => ({ isEnabled }),
        getRuleDataService: () => ({
          getResourceName: (name: string) => `.alerts-${name}`,
        }),
      }),
    },
    logger: loggerMock.create(),
  } as unknown as InitializationFlowContext;

  return { context, importer, isEnabled };
};

describe('initSecurityDashboardsFlow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('is a space-aware flow with the expected id', () => {
    expect(initSecurityDashboardsFlow.id).toBe(INITIALIZATION_FLOW_INIT_SECURITY_DASHBOARDS);
    expect(initSecurityDashboardsFlow.id).toBe('init-security-dashboards');
    expect(initSecurityDashboardsFlow.spaceAware).toBe(true);
    expect(initSecurityDashboardsFlow.runFirst).toBeUndefined();
  });

  it('skips the installation while the native dashboards flag is off', async () => {
    const { context } = createContext({ nativeDashboardsEnabled: false });

    const result = await initSecurityDashboardsFlow.runFlow(context);

    expect(result).toEqual({
      status: INITIALIZATION_FLOW_STATUS_READY,
      payload: { install_status: 'skipped', dashboard_ids: [] },
    });
    expect(installSecurityDashboardsMock).not.toHaveBeenCalled();
  });

  it('installs the dashboards for the current space and settings', async () => {
    installSecurityDashboardsMock.mockResolvedValue(['security-overview-my-space']);
    const { context, importer, isEnabled } = createContext();

    const result = await initSecurityDashboardsFlow.runFlow(context);

    expect(result).toEqual({
      status: INITIALIZATION_FLOW_STATUS_READY,
      payload: { install_status: 'installed', dashboard_ids: ['security-overview-my-space'] },
    });
    expect(installSecurityDashboardsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        savedObjectsImporter: importer,
        spaceId: 'my-space',
        alertsIndex: '.alerts-security.alerts-my-space',
        eventsIndexPatterns: ['logs-*'],
        threatIndexPatterns: ['logs-ti_*'],
      })
    );

    const { isProductFeatureEnabled } = installSecurityDashboardsMock.mock.calls[0][0];
    isProductFeatureEnabled('detections' as never);
    expect(isEnabled).toHaveBeenCalledWith('detections');
  });

  it('propagates installation errors', async () => {
    installSecurityDashboardsMock.mockRejectedValue(new Error('import failed'));
    const { context } = createContext();

    await expect(initSecurityDashboardsFlow.runFlow(context)).rejects.toThrow('import failed');
  });
});
