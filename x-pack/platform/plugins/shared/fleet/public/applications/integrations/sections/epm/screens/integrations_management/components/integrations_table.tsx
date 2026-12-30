/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState, type ReactNode } from 'react';
import {
  EuiBasicTable,
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  type CriteriaWithPagination,
  type EuiBasicTableColumn,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

import { TableIcon } from '../../../../../../../components/package_icon';
import { type UrlPagination, useAuthz, useLink } from '../../../../../../../hooks';
import { InstallationVersionStatus } from '../../installed_integrations/components/installation_version_status';
import { useInstalledIntegrationsActions } from '../../installed_integrations/hooks/use_installed_integrations_actions';
import type { IntegrationRow } from '../hooks/use_integration_rows';

import { CollectionConfigsTable } from './collection_configs_table';

const UPGRADABLE_STATUSES = new Set(['upgrade_available', 'upgrade_failed', 'install_failed']);

export const IntegrationsTable: React.FunctionComponent<{
  rows: IntegrationRow[];
  total: number;
  isLoading: boolean;
  pagination: UrlPagination;
  selection: {
    selectedRows: IntegrationRow[];
    setSelectedRows: React.Dispatch<React.SetStateAction<IntegrationRow[]>>;
  };
}> = ({ rows, total, isLoading, pagination, selection }) => {
  const authz = useAuthz();
  const { getHref } = useLink();
  const {
    actions: { bulkUpgradeIntegrationsWithConfirmModal, bulkUninstallIntegrationsWithConfirmModal },
  } = useInstalledIntegrationsActions();
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());

  const toggle = (id: string) =>
    setExpandedIds((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  // Rendered only for expanded rows, so collection configs load when a row opens.
  const itemIdToExpandedRowMap = useMemo(
    () =>
      rows.reduce<Record<string, ReactNode>>((acc, row) => {
        if (expandedIds.has(row.id)) acc[row.id] = <CollectionConfigsTable integration={row} />;
        return acc;
      }, {}),
    [rows, expandedIds]
  );

  const columns: Array<EuiBasicTableColumn<IntegrationRow>> = [
    {
      width: '40px',
      isExpander: true,
      name: (
        <EuiScreenReaderOnly>
          <span>
            {i18n.translate('xpack.fleet.integrationsManagement.expandColumn', {
              defaultMessage: 'Expand row',
            })}
          </span>
        </EuiScreenReaderOnly>
      ),
      render: (row: IntegrationRow) => {
        const label = i18n.translate('xpack.fleet.integrationsManagement.expandRowLabel', {
          defaultMessage: 'Show collection configs of {title}',
          values: { title: row.title },
        });
        return (
          <EuiToolTip content={label} disableScreenReaderOutput>
            <EuiButtonIcon
              onClick={() => toggle(row.id)}
              aria-label={label}
              aria-expanded={expandedIds.has(row.id)}
              iconType={expandedIds.has(row.id) ? 'chevronSingleDown' : 'chevronSingleRight'}
              data-test-subj={`integrationsManagementTable.expand.${row.id}`}
            />
          </EuiToolTip>
        );
      },
    },
    {
      name: i18n.translate('xpack.fleet.integrationsManagement.nameColumn', {
        defaultMessage: 'Integration',
      }),
      render: (row: IntegrationRow) => {
        const { representative: pkg } = row;
        return (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <TableIcon size="m" icons={pkg.icons} packageName={pkg.name} version={pkg.version} />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              {/* One integration view per row is later work. Until then, the representative package. */}
              <EuiLink
                href={getHref('integration_details_overview', {
                  pkgkey: `${pkg.name}-${pkg.installationInfo?.version ?? pkg.version}`,
                })}
              >
                {row.title}
              </EuiLink>
            </EuiFlexItem>
            {row.packages.length > 1 && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow">
                  <FormattedMessage
                    id="xpack.fleet.integrationsManagement.packagesBadge"
                    defaultMessage="{count} packages"
                    values={{ count: row.packages.length }}
                  />
                </EuiBadge>
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        );
      },
    },
    {
      name: i18n.translate('xpack.fleet.integrationsManagement.versionColumn', {
        defaultMessage: 'Version',
      }),
      // Several packages each have their own version: one line per package (open in #108).
      render: (row: IntegrationRow) =>
        row.packages.map((pkg) => (
          <EuiFlexGroup key={pkg.name} gutterSize="xs" alignItems="center" responsive={false}>
            {row.packages.length > 1 && (
              <EuiFlexItem grow={false}>
                <EuiText size="xs" color="subdued">
                  {pkg.name}
                </EuiText>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <InstallationVersionStatus item={pkg} />
            </EuiFlexItem>
          </EuiFlexGroup>
        )),
    },
    {
      name: i18n.translate('xpack.fleet.integrationsManagement.collectionConfigsColumn', {
        defaultMessage: 'Collection configs',
      }),
      // Until the counts API (ingest-dev#10589), the number of integration policies.
      render: (row: IntegrationRow) => (row.policyCount ? row.policyCount : '-'),
    },
    {
      actions: [
        {
          name: i18n.translate('xpack.fleet.integrationsManagement.upgradeAction', {
            defaultMessage: 'Upgrade',
          }),
          description: i18n.translate('xpack.fleet.integrationsManagement.upgradeActionDesc', {
            defaultMessage: 'Upgrade every package of this integration',
          }),
          icon: 'refresh',
          type: 'icon',
          available: () => authz.integrations.upgradePackages,
          enabled: (row) =>
            row.packages.some((pkg) => UPGRADABLE_STATUSES.has(pkg.ui.installation_status)),
          onClick: (row) =>
            bulkUpgradeIntegrationsWithConfirmModal(
              row.packages.filter((pkg) => UPGRADABLE_STATUSES.has(pkg.ui.installation_status))
            ),
        },
        {
          name: i18n.translate('xpack.fleet.integrationsManagement.uninstallAction', {
            defaultMessage: 'Uninstall',
          }),
          description: i18n.translate('xpack.fleet.integrationsManagement.uninstallActionDesc', {
            defaultMessage: 'Uninstall every package of this integration',
          }),
          icon: 'trash',
          type: 'icon',
          available: () => authz.integrations.removePackages,
          enabled: (row) => row.policyCount === 0,
          onClick: (row) => bulkUninstallIntegrationsWithConfirmModal(row.packages),
        },
      ],
    },
  ];

  return (
    <>
      <EuiText color="subdued" size="s">
        <FormattedMessage
          id="xpack.fleet.integrationsManagement.tableTotalCount"
          defaultMessage="Showing {total, plural, one {# integration} other {# integrations}}"
          values={{ total }}
        />
      </EuiText>
      <EuiSpacer size="s" />
      <EuiBasicTable
        loading={isLoading}
        items={rows}
        itemId="id"
        itemIdToExpandedRowMap={itemIdToExpandedRowMap}
        columns={columns}
        rowProps={{ 'data-test-subj': 'integrationsManagementTableRow' }}
        tableCaption={i18n.translate('xpack.fleet.integrationsManagement.tableCaption', {
          defaultMessage: 'Installed integrations',
        })}
        pagination={{
          pageIndex: pagination.pagination.currentPage - 1,
          totalItemCount: total,
          pageSize: pagination.pagination.pageSize,
          showPerPageOptions: true,
          pageSizeOptions: pagination.pageSizeOptions,
        }}
        onChange={({ page }: CriteriaWithPagination<IntegrationRow>) =>
          pagination.setPagination({ currentPage: page.index + 1, pageSize: page.size })
        }
        selection={{
          selectable: () => true,
          selected: selection.selectedRows,
          onSelectionChange: selection.setSelectedRows,
        }}
      />
    </>
  );
};
