/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';

import type { Pagination } from '../../../../../../../hooks';
import {
  groupInstalledIntegrations,
  type InstalledIntegrationMatch,
} from '../../../../../../../services/integration_groups';
import { useFilteredInstalledIntegrations } from '../../installed_integrations/hooks/use_installed_integrations';
import type {
  InstalledIntegrationsFilter,
  InstalledPackagesUIInstallationStatus,
  InstalledPackageUIPackageListItem,
} from '../../installed_integrations/types';

export type IntegrationRow = InstalledIntegrationMatch<InstalledPackageUIPackageListItem> & {
  title: string;
  /** The status of the member package that most needs attention. */
  status: InstalledPackagesUIInstallationStatus;
  /** The member package with that status, whose version and upgrade the row shows. */
  statusPackage: InstalledPackageUIPackageListItem;
  /** Integration policies across member packages, until collection config counts exist. */
  policyCount: number;
};

// Lower first: the row shows the status that most needs attention.
const STATUS_ORDER: InstalledPackagesUIInstallationStatus[] = [
  'install_failed',
  'upgrade_failed',
  'uninstalling',
  'rolling_back',
  'upgrading',
  'installing',
  'pending_upgrade_review',
  'upgrade_available',
  'declined_review',
  'installed',
  'not_installed',
];

const getStatusPackage = (
  packages: InstalledPackageUIPackageListItem[]
): InstalledPackageUIPackageListItem =>
  [...packages].sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.ui.installation_status) -
      STATUS_ORDER.indexOf(b.ui.installation_status)
  )[0];

const SCHEMA_LABELS = { ecs: 'ECS', otel: 'OTel' } as const;

/**
 * Integration rows for the management page: today's filtered installed packages, grouped by group
 * and schema, then paginated. Search and the custom filter still apply per package, so a search for
 * `aws_mq` shows the AWS (ECS) row with that one package. The status filter and its counts apply to
 * rows, by the status of the row.
 */
export const useIntegrationRows = (
  filters: InstalledIntegrationsFilter,
  pagination: Pagination,
  upgradingIntegrations?: InstalledPackageUIPackageListItem[],
  uninstallingIntegrations?: InstalledPackageUIPackageListItem[],
  rollingbackIntegrations?: InstalledPackageUIPackageListItem[],
  prereleaseIntegrationsEnabled?: boolean
) => {
  const { installationStatus, ...packageFilters } = filters;
  const { filteredPackages, customIntegrationsCount, isLoading, isInitialLoading } =
    useFilteredInstalledIntegrations(
      packageFilters,
      upgradingIntegrations,
      uninstallingIntegrations,
      rollingbackIntegrations,
      prereleaseIntegrationsEnabled
    );

  const allRows: IntegrationRow[] = useMemo(
    () =>
      groupInstalledIntegrations(filteredPackages).map((match) => {
        const baseTitle = match.group?.title ?? match.representative.title;
        const statusPackage = getStatusPackage(match.packages);
        return {
          ...match,
          // Schema only where the technology has more than one, as with grouped packages.
          title: match.groupId ? `${baseTitle} (${SCHEMA_LABELS[match.schema]})` : baseTitle,
          status: statusPackage.ui.installation_status,
          statusPackage,
          policyCount: match.packages.reduce(
            (sum, pkg) => sum + (pkg.packagePoliciesInfo?.count ?? 0),
            0
          ),
        };
      }),
    [filteredPackages]
  );

  const filteredRows = useMemo(
    () =>
      installationStatus
        ? allRows.filter((row) => installationStatus.includes(row.status))
        : allRows,
    [allRows, installationStatus]
  );

  // Counts rows, like the summary cards of the management design ("one for each technology").
  const countPerStatus = useMemo(
    () =>
      filteredRows.reduce<{ [k: string]: number | undefined }>((acc, row) => {
        acc[row.status] = (acc[row.status] ?? 0) + 1;
        return acc;
      }, {}),
    [filteredRows]
  );

  const rows = useMemo(() => {
    const startAt = (pagination.currentPage - 1) * pagination.pageSize;
    return filteredRows.slice(startAt, startAt + pagination.pageSize);
  }, [filteredRows, pagination.currentPage, pagination.pageSize]);

  return {
    rows,
    total: filteredRows.length,
    countPerStatus,
    customIntegrationsCount,
    isLoading,
    isInitialLoading,
  };
};
