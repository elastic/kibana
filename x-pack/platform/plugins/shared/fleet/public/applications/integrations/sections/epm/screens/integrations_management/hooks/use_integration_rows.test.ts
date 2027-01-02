/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';

import { useFilteredInstalledIntegrations } from '../../installed_integrations/hooks/use_installed_integrations';
import type {
  InstalledPackagesUIInstallationStatus,
  InstalledPackageUIPackageListItem,
} from '../../installed_integrations/types';

import { useIntegrationRows } from './use_integration_rows';

jest.mock('../../installed_integrations/hooks/use_installed_integrations');

const pkg = (
  name: string,
  status: InstalledPackagesUIInstallationStatus,
  group?: string
): InstalledPackageUIPackageListItem =>
  ({
    name,
    title: name,
    group,
    ui: { installation_status: status },
  }) as InstalledPackageUIPackageListItem;

const PAGINATION = { currentPage: 1, pageSize: 20 };

describe('useIntegrationRows', () => {
  beforeEach(() => {
    jest.mocked(useFilteredInstalledIntegrations).mockReturnValue({
      filteredPackages: [
        pkg('nginx', 'installed', 'nginx'),
        pkg('nginx_otel', 'upgrade_available', 'nginx'),
        pkg('redis', 'upgrade_available', 'redis'),
        pkg('system', 'installing'),
      ],
      countPerStatus: {},
      customIntegrationsCount: 0,
      isLoading: false,
      isInitialLoading: false,
    });
  });

  it('counts rows per status, not packages', () => {
    const { result } = renderHook(() => useIntegrationRows({}, PAGINATION));

    expect(result.current.total).toBe(4);
    expect(result.current.countPerStatus).toEqual({
      installed: 1,
      upgrade_available: 2,
      installing: 1,
    });
  });

  it('filters rows by their status and leaves the package filters to the package list', () => {
    const { result } = renderHook(() =>
      useIntegrationRows({ installationStatus: ['upgrade_available'], q: 'x' }, PAGINATION)
    );

    expect(result.current.rows.map(({ id }) => id)).toEqual(['nginx:otel', 'redis:ecs']);
    expect(useFilteredInstalledIntegrations).toHaveBeenLastCalledWith(
      { q: 'x' },
      undefined,
      undefined,
      undefined,
      undefined
    );
  });

  it('shows the version of the package that most needs attention', () => {
    jest.mocked(useFilteredInstalledIntegrations).mockReturnValue({
      filteredPackages: [
        pkg('apache', 'installed', 'apache'),
        pkg('apache_extra', 'upgrade_failed', 'apache'),
      ],
      countPerStatus: {},
      customIntegrationsCount: 0,
      isLoading: false,
      isInitialLoading: false,
    });
    const { result } = renderHook(() => useIntegrationRows({}, PAGINATION));

    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0].status).toBe('upgrade_failed');
    expect(result.current.rows[0].statusPackage.name).toBe('apache_extra');
  });
});
