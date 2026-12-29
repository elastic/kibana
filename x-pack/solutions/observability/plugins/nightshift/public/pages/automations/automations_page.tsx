/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { EuiConfirmModal, EuiLoadingSpinner, EuiSpacer } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { KbnDangerCallout, KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import { useHistory, useParams } from 'react-router-dom';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';
import { RETRY_BUTTON_LABEL } from '../../common/messages';
import { useAllRelayAppBindings } from '../../data/relay_apps/use_relay_app_bindings';
import {
  MANAGE_SECURITY_REQUIRED_BODY,
  useAutomationPermissions,
  MANAGE_SECURITY_REQUIRED_TITLE,
} from '../../data/automations/edit_permission';
import { CreateAutomationFlyout } from '../../components/entities/automation/create_flyout/create_automation_flyout';
import { useAutomationFilters } from './hooks/use_automation_filters';
import { useAutomationUsage, type TimeRange } from './hooks/use_automation_usage';
import { useGlobalLimit } from '../../data/run_quotas/use_global_limit';
import {
  AUTOMATIONS_LOAD_ERROR_TITLE,
  useCreateAutomation,
  useCurrentUsername,
  useDeleteAutomation,
  useRefreshAutomations,
  useRunAutomation,
  useFetchAutomations,
  useAutomationsLastRuns,
  type Automation,
} from '../../data/automations/use_automations';
import { AutomationsEmptyPrompt, FilteredEmptyPrompt } from './list/automations_empty_prompt';
import { AutomationsTable } from './list/automations_table';
import { AutomationsToolbar } from './list/automations_toolbar';
import { GlobalLimitCallout } from '../../components/entities/automation/global_limit_callout';
import { RateLimitCallout } from './list/rate_limit_callout';
import { getDeleteConfirmTitle, listLabels } from './list/translations';
import { toCloneRequestBody } from './utils/clone_automation';
import { AutomationDetailFlyout } from './detail_flyout/automation_detail_flyout';
import {
  getAutomationFacets,
  isAutomationRateLimited,
  isOnlyRateLimitedFilter,
  statusLabels,
} from './utils/filter_automations';

const DEFAULT_PAGE_SIZE = 10;

export const AutomationsPage = (): React.ReactElement => {
  const history = useHistory();
  const { id } = useParams<{ id: string }>();
  const { canManage, editDisabledReason } = useAutomationPermissions();
  const { data, error, isInitialLoading, refetch } = useFetchAutomations();
  const connectedChannels = useAllRelayAppBindings();
  const deleteAutomation = useDeleteAutomation();
  const runAutomation = useRunAutomation();
  const refreshAutomations = useRefreshAutomations();
  const createAutomation = useCreateAutomation();
  const cloneAutomation = useCreateAutomation(true);
  const currentUsername = useCurrentUsername();
  const [automationToDelete, setAutomationToDelete] = useState<Automation | undefined>();
  const [range, setRange] = useState<TimeRange>({ start: 'now-48h', end: 'now' });
  const [rangeLabel, setRangeLabel] = useState(listLabels.last48Hours);
  const [refreshedAt, setRefreshedAt] = useState(() => Date.now());
  const requestRun = (automation: Automation) =>
    runAutomation.mutate(automation, { onSuccess: () => setRefreshedAt(Date.now()) });
  const [order, setOrder] = useState<string[]>([]);
  const [page, setPage] = useState({ index: 0, size: DEFAULT_PAGE_SIZE });
  const automations = useMemo(() => data?.automations ?? [], [data?.automations]);
  const {
    data: lastRuns,
    isInitialLoading: isLoadingLastRuns,
    isError: didLastRunsFail,
    isFetching: isFetchingLastRuns,
    refetch: refetchLastRuns,
  } = useAutomationsLastRuns(automations.length > 0);
  const isCreating = id === 'new';
  const detailAutomation = isCreating
    ? undefined
    : automations.find((automation) => automation.id === id);
  const navigate = (path: string) => history.push(path);
  const { runRange, runCounts, usedToday } = useAutomationUsage(automations, range, refreshedAt);
  const isRateLimited = (automation: Automation) =>
    isAutomationRateLimited(automation, usedToday.get(automation.id) ?? 0);
  const getFacets = (automation: Automation) =>
    getAutomationFacets(automation, { isRateLimited: isRateLimited(automation), currentUsername });
  const {
    filters,
    setFilter,
    showOnlyStatus,
    clearFilterSelections,
    clearSearchAndFilters,
    hasFilterSelections,
    hasActiveFilters,
    visibleAutomations,
    options,
  } = useAutomationFilters(automations, getFacets);
  const {
    isReached: isGlobalLimitReached,
    blockingLimit,
    limit: globalLimit,
    settingsHref: globalLimitSettingsHref,
    refetch: refetchQuotas,
  } = useGlobalLimit();
  const rateLimitedCount = automations.filter(isRateLimited).length;
  const openCreateFlyout = canManage ? () => navigate('/automations/new') : undefined;
  const isEmpty = !isInitialLoading && !error && automations.length === 0;
  const lastPageIndex = Math.max(0, Math.ceil(visibleAutomations.length / page.size) - 1);
  const pageIndex = Math.min(page.index, lastPageIndex);
  const filtersKey = JSON.stringify(filters);

  useEffect(() => setPage((current) => ({ ...current, index: 0 })), [filtersKey]);
  useEffect(() => {
    const isUnknownAutomation = Boolean(id) && !isCreating && Boolean(data) && !detailAutomation;
    if (isUnknownAutomation || (isCreating && !canManage)) history.replace('/automations');
  }, [id, isCreating, canManage, data, detailAutomation, history]);

  const orderedAutomations = order.flatMap((orderedId) =>
    visibleAutomations.filter((automation) => automation.id === orderedId)
  );
  const cloneNames = automations.map(({ name }) => name);

  const renderContent = () => {
    if (isInitialLoading) return <EuiLoadingSpinner size="l" />;
    if (error && !data) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={AUTOMATIONS_LOAD_ERROR_TITLE}
          actionProps={{
            primary: {
              children: RETRY_BUTTON_LABEL,
              iconType: 'refresh',
              onClick: () => refetch(),
              'data-test-subj': 'nightshiftAutomationsPageButton',
            },
          }}
        />
      );
    }
    if (visibleAutomations.length === 0) {
      return hasActiveFilters ? (
        <FilteredEmptyPrompt onClearFilters={clearSearchAndFilters} />
      ) : (
        <AutomationsEmptyPrompt
          onCreate={openCreateFlyout}
          createDisabledReason={editDisabledReason}
        />
      );
    }
    return (
      <AutomationsTable
        automations={visibleAutomations}
        canManage={canManage}
        onRun={requestRun}
        isRunPending={runAutomation.isLoading}
        editDisabledReason={editDisabledReason}
        runCounts={runCounts}
        lastRuns={didLastRunsFail ? undefined : lastRuns}
        isLoadingLastRuns={isLoadingLastRuns}
        usedToday={usedToday}
        getFacets={getFacets}
        isRateLimited={isRateLimited}
        isGlobalLimitReached={isGlobalLimitReached}
        connectedChannels={connectedChannels}
        pageIndex={pageIndex}
        pageSize={page.size}
        onPageChange={(index, size) => setPage({ index, size })}
        onClone={(automation) => cloneAutomation.mutate(toCloneRequestBody(automation, cloneNames))}
        onDelete={setAutomationToDelete}
        onOpenAutomation={(automation) => navigate(`/automations/${automation.id}`)}
        onOpenRuns={(automation, status) =>
          navigate(`/automations/${automation.id}/runs?status=${status}`)
        }
        selectedId={id}
        onOrderChange={setOrder}
      />
    );
  };

  return (
    <>
      {editDisabledReason && (
        <>
          <KbnInfoCallout
            size="s"
            title={MANAGE_SECURITY_REQUIRED_TITLE}
            data-test-subj="nightshiftAutomationsServiceAccountReadOnly"
          >
            {MANAGE_SECURITY_REQUIRED_BODY}
          </KbnInfoCallout>
          <EuiSpacer size="m" />
        </>
      )}
      {!isEmpty && (
        <>
          {blockingLimit && globalLimit !== undefined && (
            <>
              <GlobalLimitCallout
                group={blockingLimit}
                limit={globalLimit}
                settingsHref={globalLimitSettingsHref}
              />
              <EuiSpacer size="m" />
            </>
          )}
          {!isGlobalLimitReached && rateLimitedCount > 0 && (
            <>
              <RateLimitCallout
                count={rateLimitedCount}
                onShow={
                  isOnlyRateLimitedFilter(filters)
                    ? undefined
                    : () => showOnlyStatus(statusLabels.rateLimited)
                }
              />
              <EuiSpacer size="m" />
            </>
          )}
          <AutomationsToolbar
            filters={filters}
            options={options}
            hasFilterSelections={hasFilterSelections}
            hasActiveFilters={hasActiveFilters}
            visibleCount={visibleAutomations.length}
            totalCount={automations.length}
            pageIndex={pageIndex}
            pageSize={page.size}
            onFilterChange={setFilter}
            onClearFilters={clearFilterSelections}
            onRangeChange={(nextRange, label) => {
              setRange(nextRange);
              setRangeLabel(label);
              setRefreshedAt(Date.now());
            }}
            onRefresh={() => {
              setRefreshedAt(Date.now());
              refreshAutomations();
              refetchQuotas();
            }}
            onCreate={openCreateFlyout}
            createDisabledReason={editDisabledReason}
          />
        </>
      )}
      {didLastRunsFail && visibleAutomations.length > 0 && (
        <>
          <KbnWarningCallout
            announceOnMount
            size="s"
            title={listLabels.lastRunLoadErrorTitle}
            text={listLabels.lastRunLoadErrorDescription}
            actionProps={{
              primary: {
                children: RETRY_BUTTON_LABEL,
                iconType: 'refresh',
                isLoading: isFetchingLastRuns,
                onClick: () => refetchLastRuns(),
              },
            }}
          />
          <EuiSpacer size="m" />
        </>
      )}
      {renderContent()}
      {isCreating && canManage && (
        <CreateAutomationFlyout
          tagSuggestions={options.tags.map(({ label }) => label)}
          onClose={() => navigate('/automations')}
          isSaving={createAutomation.isLoading}
          onSave={(configuration) =>
            createAutomation.mutate(configuration, {
              onSuccess: (created) => history.replace(`/automations/${created.id}`),
            })
          }
        />
      )}
      {detailAutomation && (
        <AutomationDetailFlyout
          key={detailAutomation.id}
          automations={orderedAutomations}
          automation={detailAutomation}
          canManage={canManage}
          onRun={requestRun}
          isRunPending={runAutomation.isLoading}
          editDisabledReason={editDisabledReason}
          usedToday={usedToday.get(detailAutomation.id) ?? 0}
          runRange={runRange}
          rangeLabel={rangeLabel}
          onClose={() => navigate('/automations')}
          onClone={(automation) =>
            cloneAutomation.mutate(toCloneRequestBody(automation, cloneNames), {
              onSuccess: ({ id: copyId }) => navigate(`/automations/${copyId}`),
            })
          }
          onDelete={setAutomationToDelete}
        />
      )}
      {automationToDelete && (
        <EuiConfirmModal
          title={getDeleteConfirmTitle(automationToDelete.name)}
          onCancel={() => setAutomationToDelete(undefined)}
          onConfirm={() => {
            deleteAutomation.mutate(
              { id: automationToDelete.id, name: automationToDelete.name },
              { onSuccess: () => setAutomationToDelete(undefined) }
            );
          }}
          cancelButtonText={listLabels.cancel}
          confirmButtonText={listLabels.delete}
          cancelButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CANCEL_AUTOMATION_DELETE,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
          })}
          confirmButtonProps={getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CONFIRM_AUTOMATION_DELETE,
            element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
          })}
          buttonColor="danger"
          isLoading={deleteAutomation.isLoading}
          aria-label={getDeleteConfirmTitle(automationToDelete.name)}
        >
          <p>{listLabels.deleteBody}</p>
        </EuiConfirmModal>
      )}
    </>
  );
};
