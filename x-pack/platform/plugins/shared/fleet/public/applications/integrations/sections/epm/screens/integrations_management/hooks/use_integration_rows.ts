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

const worstStatus = (
  packages: InstalledPackageUIPackageListItem[]
): InstalledPackagesUIInstallationStatus =>
  packages
    .map((pkg) => pkg.ui.installation_status)
    .sort((a, b) => STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b))[0];

const SCHEMA_LABELS = { ecs: 'ECS', otel: 'OTel' } as const;

/**
 * Integration rows for the management page: today's filtered installed packages, grouped by group
 * and schema, then paginated. Filters still apply per package, so a search for `aws_mq` shows the
 * AWS (ECS) row with that one package.
 */
export const useIntegrationRows = (
  filters: InstalledIntegrationsFilter,
  pagination: Pagination,
  upgradingIntegrations?: InstalledPackageUIPackageListItem[],
  uninstallingIntegrations?: InstalledPackageUIPackageListItem[],
  rollingbackIntegrations?: InstalledPackageUIPackageListItem[],
  prereleaseIntegrationsEnabled?: boolean
) => {
  const { filteredPackages, ...rest } = useFilteredInstalledIntegrations(
    filters,
    upgradingIntegrations,
    uninstallingIntegrations,
    rollingbackIntegrations,
    prereleaseIntegrationsEnabled
  );

  const allRows: IntegrationRow[] = useMemo(
    () =>
      groupInstalledIntegrations(filteredPackages).map((match) => {
        const baseTitle = match.group?.title ?? match.representative.title;
        return {
          ...match,
          // Schema only where the technology has more than one, as with grouped packages.
          title: match.groupId ? `${baseTitle} (${SCHEMA_LABELS[match.schema]})` : baseTitle,
          status: worstStatus(match.packages),
          policyCount: match.packages.reduce(
            (sum, pkg) => sum + (pkg.packagePoliciesInfo?.count ?? 0),
            0
          ),
        };
      }),
    [filteredPackages]
  );

  const rows = useMemo(() => {
    const startAt = (pagination.currentPage - 1) * pagination.pageSize;
    return allRows.slice(startAt, startAt + pagination.pageSize);
  }, [allRows, pagination.currentPage, pagination.pageSize]);

  return { rows, total: allRows.length, ...rest };
};
