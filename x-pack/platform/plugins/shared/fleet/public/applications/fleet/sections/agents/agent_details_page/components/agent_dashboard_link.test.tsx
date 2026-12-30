/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';

import { createFleetTestRendererMock } from '../../../../../../mock';
import type { Agent, AgentPolicy } from '../../../../types';
import { useGetPackageInfoByKeyQuery } from '../../../../../../hooks/use_request/epm';
import { useDashboardLocator } from '../../../../../../hooks/use_locator';
import { useFleetStatus } from '../../../../../../hooks/use_fleet_status';

import {
  FLEET_OTEL_COLLECTOR_INTERNAL_TELEMETRY_PACKAGE,
  DASHBOARD_LOCATORS_IDS,
} from '../../../../../../../common/constants';

import { AgentDashboardLink, isKibanaAssetsInstalledInSpace } from './agent_dashboard_link';

const mockedUseGetPackageInfoByKeyQuery = useGetPackageInfoByKeyQuery as jest.MockedFunction<
  typeof useGetPackageInfoByKeyQuery
>;
const mockedUseDashboardLocator = jest.mocked(useDashboardLocator);
const mockedUseFleetStatus = jest.mocked(useFleetStatus);

jest.mock('../../../../../../hooks/use_fleet_status', () => ({
  FleetStatusProvider: (props: any) => {
    return props.children;
  },
  useFleetStatus: jest.fn().mockReturnValue({ spaceId: 'default' }),
}));

jest.mock('../../../../../../hooks/use_request/epm');

jest.mock('../../../../../../hooks/use_locator', () => {
  return {
    useDashboardLocator: jest.fn().mockImplementation(() => {
      return {
        id: 'DASHBOARD_APP_LOCATOR',
        getRedirectUrl: jest.fn().mockReturnValue('app/dashboards#/view/elastic_agent-a0001'),
      };
    }),
  };
});

describe('AgentDashboardLink', () => {
  beforeEach(() => {
    mockedUseFleetStatus.mockReturnValue({ spaceId: 'default' } as ReturnType<
      typeof useFleetStatus
    >);
    mockedUseDashboardLocator.mockReturnValue({
      id: 'DASHBOARD_APP_LOCATOR',
      getRedirectUrl: jest.fn().mockReturnValue('app/dashboards#/view/elastic_agent-a0001'),
    } as any);
  });

  it('should enable the button if elastic_agent package is installed and policy has monitoring enabled', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
          installationInfo: {
            install_status: 'installed',
            installed_kibana_space_id: 'default',
          },
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
          } as unknown as AgentPolicy
        }
      />
    );

    expect(result.queryByRole('link')).not.toBeNull();
    expect(result.getByRole('link').hasAttribute('href')).toBeTruthy();
  });

  it('should not enable the button if elastic_agent package is not installed and policy has monitoring enabled', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'not_installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
          } as unknown as AgentPolicy
        }
      />
    );

    expect(result.queryByRole('link')).toBeNull();
    expect(result.queryByRole('button')).not.toBeNull();
    expect(result.getByRole('button').hasAttribute('disabled')).toBeTruthy();
  });

  it('should link to the agent policy settings tab if logs and metrics are not enabled for that policy', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            id: 'policy123',
            monitoring_enabled: [],
          } as unknown as AgentPolicy
        }
      />
    );

    const link = result.queryByRole('link');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/mock/app/fleet/policies/policy123/settings');
  });

  it('should link to the agent policy settings tab if only traces are enabled for that policy', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            id: 'policy123',
            monitoring_enabled: ['traces'],
          } as unknown as AgentPolicy
        }
      />
    );

    const link = result.queryByRole('link');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/mock/app/fleet/policies/policy123/settings');
  });

  it('should link to the agent policy settings tab if only logs are enabled (no metrics)', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            id: 'policy123',
            monitoring_enabled: ['logs'],
          } as unknown as AgentPolicy
        }
      />
    );

    const link = result.queryByRole('link');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/mock/app/fleet/policies/policy123/settings');
  });

  it('it should disable the button if the agent policy is managed', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: [],
            is_managed: true,
          } as unknown as AgentPolicy
        }
      />
    );

    expect(
      result.getByTestId('agentDetails.enableMetricsButton').hasAttribute('disabled')
    ).toBeTruthy();
  });

  it('should disable the metrics button for an agentless agent, even if the policy has metrics monitoring', async () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
    const testRenderer = createFleetTestRendererMock();

    const result = testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'agent-id-123',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
            is_managed: false,
            supports_agentless: true,
          } as unknown as AgentPolicy
        }
      />
    );

    expect(result.queryByText('View more agent metrics')).not.toBeInTheDocument();
    expect(
      result.getByTestId('agentDetails.enableMetricsButton').hasAttribute('disabled')
    ).toBeTruthy();
  });

  it('should use the otel_collector_internal_telemetry package for OPAMP agents', () => {
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
          installationInfo: {
            install_status: 'installed',
            installed_kibana_space_id: 'default',
          },
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);

    const testRenderer = createFleetTestRendererMock();

    testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'opamp-agent',
            type: 'OPAMP',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
          } as unknown as AgentPolicy
        }
      />
    );

    expect(mockedUseGetPackageInfoByKeyQuery).toHaveBeenCalledWith(
      FLEET_OTEL_COLLECTOR_INTERNAL_TELEMETRY_PACKAGE
    );
  });

  it('should use the OTEL telemetry dashboard locator for OPAMP agents', () => {
    const getRedirectUrl = jest.fn().mockReturnValue('app/dashboards#/view/otel');
    mockedUseDashboardLocator.mockReturnValue({
      id: 'DASHBOARD_APP_LOCATOR',
      getRedirectUrl,
    } as any);
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
          installationInfo: {
            install_status: 'installed',
            installed_kibana_space_id: 'default',
          },
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);

    const testRenderer = createFleetTestRendererMock();

    testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'opamp-agent',
            type: 'OPAMP',
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
          } as unknown as AgentPolicy
        }
      />
    );

    expect(getRedirectUrl).toHaveBeenCalledWith({
      dashboardId: DASHBOARD_LOCATORS_IDS.OTEL_COLLECTOR_INTERNAL_TELEMETRY,
      query: {
        language: 'kuery',
        query: 'service.instance.id:"opamp-agent"',
      },
    });
  });

  it('should use elastic.display.name as service.instance.id when present', () => {
    const getRedirectUrl = jest.fn().mockReturnValue('app/dashboards#/view/otel');
    mockedUseDashboardLocator.mockReturnValue({
      id: 'DASHBOARD_APP_LOCATOR',
      getRedirectUrl,
    } as any);
    mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
      isLoading: false,
      data: {
        item: {
          status: 'installed',
          installationInfo: {
            install_status: 'installed',
            installed_kibana_space_id: 'default',
          },
        },
      },
    } as ReturnType<typeof useGetPackageInfoByKeyQuery>);

    const testRenderer = createFleetTestRendererMock();

    testRenderer.render(
      <AgentDashboardLink
        agent={
          {
            id: 'opamp-agent',
            type: 'OPAMP',
            non_identifying_attributes: { 'elastic.display.name': 'my-collector-host' },
          } as unknown as Agent
        }
        agentPolicy={
          {
            monitoring_enabled: ['logs', 'metrics'],
          } as unknown as AgentPolicy
        }
      />
    );

    expect(getRedirectUrl).toHaveBeenCalledWith({
      dashboardId: DASHBOARD_LOCATORS_IDS.OTEL_COLLECTOR_INTERNAL_TELEMETRY,
      query: {
        language: 'kuery',
        query: 'service.instance.id:"my-collector-host"',
      },
    });
  });

  describe.each([
    ['the active space is default', 'default'],
    ['the active space is unknown', undefined],
  ])('when installed_kibana_space_id is not populated and %s', (_name, spaceId) => {
    it('should enable the button', () => {
      mockedUseFleetStatus.mockReturnValue({ spaceId } as ReturnType<typeof useFleetStatus>);
      mockedUseGetPackageInfoByKeyQuery.mockReturnValue({
        isLoading: false,
        data: {
          item: {
            status: 'installed',
            installationInfo: { install_status: 'installed' },
          },
        },
      } as ReturnType<typeof useGetPackageInfoByKeyQuery>);
      const testRenderer = createFleetTestRendererMock();

      const result = testRenderer.render(
        <AgentDashboardLink
          agent={{ id: 'agent-id-123' } as unknown as Agent}
          agentPolicy={{ monitoring_enabled: ['logs', 'metrics'] } as unknown as AgentPolicy}
        />
      );

      expect(result.getByRole('link').hasAttribute('href')).toBeTruthy();
    });
  });
});

describe('isKibanaAssetsInstalledInSpace', () => {
  const installed = (installationInfo: Record<string, unknown>) =>
    ({
      item: {
        status: 'installed',
        installationInfo: { install_status: 'installed', ...installationInfo },
      },
    }) as any;

  it.each([
    ['default', 'default', true],
    [undefined, 'default', true],
    ['default', undefined, true],
    [undefined, undefined, true],
    ['custom', 'custom', true],
    ['custom', 'default', false],
    ['custom', undefined, false],
    ['default', 'custom', false],
    [undefined, 'custom', false],
  ])(
    'with active space %s and installed_kibana_space_id %s returns %s',
    (spaceId, installedSpaceId, expected) => {
      expect(
        isKibanaAssetsInstalledInSpace(
          spaceId,
          installed({ installed_kibana_space_id: installedSpaceId })
        )
      ).toBe(expected);
    }
  );

  it('returns true when the package is installed in an additional space', () => {
    expect(
      isKibanaAssetsInstalledInSpace(
        'other',
        installed({
          installed_kibana_space_id: 'default',
          additional_spaces_installed_kibana: { other: [] },
        })
      )
    ).toBe(true);
  });
});
