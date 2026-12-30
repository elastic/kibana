/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import semverLt from 'semver/functions/lt';

import { useLocalSearch } from '../../../../../hooks';
import type { PackageListItem } from '../../../../../../../../common';
import { useGetPackagesQuery, type Pagination } from '../../../../../../../hooks';
import type {
  InstalledIntegrationsFilter,
  InstalledPackagesUIInstallationStatus,
  InstalledPackageUIPackageListItem,
} from '../types';

function getIntegrationStatus(
  item: PackageListItem,
  isUpgrading: boolean,
  isUninstalling: boolean,
  isRollingback: boolean
): InstalledPackagesUIInstallationStatus {
  if (isUpgrading) {
    return 'upgrading';
  }
  if (isUninstalling) {
    return 'uninstalling';
  }
  if (isRollingback) {
    return 'rolling_back';
  }
  if (item.status === 'install_failed') {
    return 'install_failed';
  } else if (item.status === 'installed') {
    const isUpgradeFailed = item?.installationInfo?.latest_install_failed_attempts?.some(
      (attempt) =>
        item.installationInfo && semverLt(item.installationInfo.version, attempt.target_version)
    );

    const review = item?.installationInfo?.pending_upgrade_review;
    const keepUpToDate = item?.installationInfo?.keep_policies_up_to_date === true;
    const hasPendingUpgradeReview =
      keepUpToDate && !!review && (!review.action || review.action === 'pending');
    const hasDeclinedReview = keepUpToDate && !!review && review.action === 'declined';

    const isUpgradeAvailable =
      (item?.installationInfo && semverLt(item.installationInfo.version, item.version)) ?? false;

    return isUpgradeFailed
      ? 'upgrade_failed'
      : hasPendingUpgradeReview
        ? 'pending_upgrade_review'
        : hasDeclinedReview
          ? 'declined_review'
          : isUpgradeAvailable
            ? 'upgrade_available'
            : 'installed';
  }

  return item.status ?? 'not_installed';
}

/**
 * Installed packages with their UI status, filtered by the URL filters but not paginated, so a page
 * can group them before paginating.
 */
export function useFilteredInstalledIntegrations(
  filters: InstalledIntegrationsFilter,
  upgradingIntegrations?: InstalledPackageUIPackageListItem[],
  uninstallingIntegrations?: InstalledPackageUIPackageListItem[],
  rollingbackIntegrations?: InstalledPackageUIPackageListItem[],
  prereleaseIntegrationsEnabled?: boolean
) {
  const { data, isInitialLoading, isLoading } = useGetPackagesQuery({
    withPackagePoliciesCount: true,
    prerelease: prereleaseIntegrationsEnabled,
  });

  const internalInstalledPackages: InstalledPackageUIPackageListItem[] = useMemo(
    () =>
      // Filter not installed packages
      (data?.items.filter((item) => item.status !== 'not_installed') ?? [])
        // Add extra properties
        .map((item) => ({
          ...item,
          ui: {
            installation_status: getIntegrationStatus(
              item,
              upgradingIntegrations?.some((u) => u.name === item.name) ?? false,
              uninstallingIntegrations?.some((u) => u.name === item.name) ?? false,
              rollingbackIntegrations?.some((u) => u.name === item.name) ?? false
            ),
          },
        })),
    [data, upgradingIntegrations, uninstallingIntegrations, rollingbackIntegrations]
  );

  const localSearch = useLocalSearch(internalInstalledPackages, isInitialLoading);

  const internalInstalledPackagesFiltered: InstalledPackageUIPackageListItem[] = useMemo(() => {
    const searchResults: InstalledPackageUIPackageListItem[] =
      filters.q && localSearch
        ? (localSearch.search(filters.q) as InstalledPackageUIPackageListItem[])
        : [];

    return (
      internalInstalledPackages
        // Filter according to filters
        .filter((item) => {
          const validInstalationStatus = filters.installationStatus
            ? filters.installationStatus.includes(item.ui.installation_status)
            : true;

          const validSearchTerms = filters.q ? searchResults.find((s) => s.id === item.id) : true;

          const validCustomIntegrations = filters.customIntegrations
            ? item.categories?.includes('custom')
            : true;

          return validInstalationStatus && validSearchTerms && validCustomIntegrations;
        })
    );
  }, [internalInstalledPackages, localSearch, filters]);

  const countPerStatus = useMemo(() => {
    return internalInstalledPackagesFiltered.reduce(
      (acc, item) => {
        if (!acc[item.ui.installation_status]) {
          acc[item.ui.installation_status] = 0;
        }
        (acc[item.ui.installation_status] as number)++;

        return acc;
      },
      {} as { [k: string]: number | undefined }
    );
  }, [internalInstalledPackagesFiltered]);

  const customIntegrationsCount = useMemo(() => {
    return internalInstalledPackages.reduce((acc, item) => {
      return item.categories?.includes('custom') ? acc + 1 : acc;
    }, 0);
  }, [internalInstalledPackages]);

  return {
    filteredPackages: internalInstalledPackagesFiltered,
    countPerStatus,
    customIntegrationsCount,
    isInitialLoading,
    isLoading,
  };
}

export function useInstalledIntegrations(
  filters: InstalledIntegrationsFilter,
  pagination: Pagination,
  upgradingIntegrations?: InstalledPackageUIPackageListItem[],
  uninstallingIntegrations?: InstalledPackageUIPackageListItem[],
  rollingbackIntegrations?: InstalledPackageUIPackageListItem[],
  prereleaseIntegrationsEnabled?: boolean
) {
  const { filteredPackages, ...rest } = useFilteredInstalledIntegrations(
    filters,
    upgradingIntegrations,
    uninstallingIntegrations,
    rollingbackIntegrations,
    prereleaseIntegrationsEnabled
  );

  const installedPackages: InstalledPackageUIPackageListItem[] = useMemo(() => {
    // Pagination
    const startAt = (pagination.currentPage - 1) * pagination.pageSize;
    return filteredPackages.slice(startAt, startAt + pagination.pageSize);
  }, [filteredPackages, pagination.currentPage, pagination.pageSize]);

  return {
    total: filteredPackages.length,
    installedPackages,
    ...rest,
  };
}
