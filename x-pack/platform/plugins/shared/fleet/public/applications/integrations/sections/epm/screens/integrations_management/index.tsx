/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@kbn/react-query';
import { EuiSpacer } from '@elastic/eui';

import { Loading } from '../../../../../../components';
import { useUrlPagination } from '../../../../../../hooks';
import { InstalledIntegrationsSearchBar } from '../installed_integrations/components/installed_integrations_search_bar';
import { BulkActionContextProvider } from '../installed_integrations/hooks/use_bulk_actions_context';
import { useInstalledIntegrationsActions } from '../installed_integrations/hooks/use_installed_integrations_actions';
import { useUrlFilters } from '../installed_integrations/hooks/use_url_filters';

import { IntegrationsTable } from './components/integrations_table';
import { useIntegrationRows, type IntegrationRow } from './hooks/use_integration_rows';

const INSTALLING_POLL_INTERVAL_MS = 5000;

const IntegrationsManagementPageContent: React.FunctionComponent<{
  prereleaseIntegrationsEnabled: boolean;
}> = ({ prereleaseIntegrationsEnabled }) => {
  const filters = useUrlFilters();
  const pagination = useUrlPagination();
  const { upgradingIntegrations, uninstallingIntegrations, rollingbackIntegrations } =
    useInstalledIntegrationsActions();
  const { rows, total, countPerStatus, customIntegrationsCount, isLoading, isInitialLoading } =
    useIntegrationRows(
      filters,
      pagination.pagination,
      upgradingIntegrations,
      uninstallingIntegrations,
      rollingbackIntegrations,
      prereleaseIntegrationsEnabled
    );
  const [selectedRows, setSelectedRows] = useState<IntegrationRow[]>([]);

  // A wizard install keeps going after its modal closes: poll while a row is installing, so it
  // shows as Installing and then as installed.
  const queryClient = useQueryClient();
  const hasInstallingRow = rows.some(({ status }) => status === 'installing');
  useEffect(() => {
    if (!hasInstallingRow) return;
    const interval = setInterval(
      () => queryClient.invalidateQueries({ queryKey: ['get-packages'] }),
      INSTALLING_POLL_INTERVAL_MS
    );
    return () => clearInterval(interval);
  }, [hasInstallingRow, queryClient]);
  // Bulk actions work on packages: a selected integration selects all its packages.
  const selectedPackages = useMemo(
    () => selectedRows.flatMap(({ packages }) => packages),
    [selectedRows]
  );

  if (isInitialLoading) {
    return <Loading />;
  }

  return (
    <>
      <InstalledIntegrationsSearchBar
        filters={filters}
        customIntegrationsCount={customIntegrationsCount}
        countPerStatus={countPerStatus}
        selectedItems={selectedPackages}
      />
      <EuiSpacer size="l" />
      <IntegrationsTable
        rows={rows}
        total={total}
        isLoading={isLoading}
        pagination={pagination}
        selection={{ selectedRows, setSelectedRows }}
      />
    </>
  );
};

/** The first integrations management page, behind `fleet.enableIntegrationsManagement`. */
export const IntegrationsManagementPage: React.FunctionComponent<{
  prereleaseIntegrationsEnabled: boolean;
}> = ({ prereleaseIntegrationsEnabled }) => (
  <BulkActionContextProvider>
    <IntegrationsManagementPageContent
      prereleaseIntegrationsEnabled={prereleaseIntegrationsEnabled}
    />
  </BulkActionContextProvider>
);
