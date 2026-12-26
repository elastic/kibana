/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFilterGroup,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPageTemplate,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AppHeader } from '@kbn/app-header';
import type { AppMenuConfig, AppMenuItemType } from '@kbn/core-chrome-app-menu-components';
import { i18n } from '@kbn/i18n';
import type { WorkflowsSearchParams } from '@kbn/workflows';
import { WORKFLOW_EXECUTION_STATS_BAR_SETTING_ID } from '@kbn/workflows/common/constants';
import {
  useShowManagedWorkflowsSetting,
  useWorkflows,
  useWorkflowsCapabilities,
} from '@kbn/workflows-ui';
import { sortFilterOptionsByLabel } from './sort_filter_options_by_label';
import {
  parseBooleanFilterValue,
  parseWorkflowsUrlSearchParams,
  serializeWorkflowsUrlSearchParams,
} from './url_search_params';
import { PLUGIN_ID, WORKFLOWS_DOCUMENTATION_URL } from '../../../common';
import { APP_PATHS } from '../../app_paths';
import { useCanManageSecrets } from '../../entities/secrets';
import { useWorkflowFiltersOptions } from '../../entities/workflows/model/use_workflow_stats';
import { ImportWorkflowsFlyout } from '../../features/import_workflows/ui/import_workflows_flyout';
import { WorkflowExecutionStatsBar } from '../../features/workflow_executions_stats/ui';
import { WorkflowList } from '../../features/workflow_list';
import { useKibana } from '../../hooks/use_kibana';
import { useWorkflowsBreadcrumbs } from '../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs';
import { getAddConnectorsMenuItem } from '../../shared/ui/get_add_connectors_menu_item';
import { shouldShowWorkflowsEmptyState } from '../../shared/utils/workflow_utils';
import { WorkflowsFilterPopover } from '../../widgets/workflow_filter_popover/workflow_filter_popover';
import { WorkflowSearchField } from '../../widgets/workflow_search_field/ui/workflow_search_field';

const MANAGED_FILTER_OPTIONS = [
  {
    label: i18n.translate('workflows.management.managedFilter.customOptionLabel', {
      defaultMessage: 'Custom',
    }),
    key: 'unmanaged',
  },
  {
    label: i18n.translate('workflows.management.managedFilter.managedOptionLabel', {
      defaultMessage: 'Managed',
    }),
    key: 'managed',
  },
];

const getSelectedManagedFilterValues = (
  managed: WorkflowsSearchParams['managed']
): Array<'unmanaged' | 'managed'> => {
  if (managed === 'all') {
    return ['unmanaged', 'managed'];
  }

  if (managed === 'managed') {
    return ['managed'];
  }

  return ['unmanaged'];
};

const getManagedFilterValue = (
  selectedValues: Array<'unmanaged' | 'managed'>
): WorkflowsSearchParams['managed'] => {
  const selectedValuesSet = new Set(selectedValues);
  const isCustomSelected = selectedValuesSet.has('unmanaged');
  const isManagedSelected = selectedValuesSet.has('managed');

  if (isCustomSelected && isManagedSelected) {
    return 'all';
  }

  if (isManagedSelected) {
    return 'managed';
  }

  return undefined;
};

export function WorkflowsPage() {
  const { application, featureFlags } = useKibana().services;
  const isManagedWorkflowsSettingEnabled = useShowManagedWorkflowsSetting();
  const { canCreateWorkflow, canReadWorkflow, canReadManagedWorkflow, canUpdateWorkflow } =
    useWorkflowsCapabilities();
  const showManagedWorkflowsFilter = Boolean(
    isManagedWorkflowsSettingEnabled && canReadWorkflow && canReadManagedWorkflow
  );
  const { euiTheme } = useEuiTheme();
  const location = useLocation();

  const search = useMemo<WorkflowsSearchParams>(() => {
    const nextSearch = parseWorkflowsUrlSearchParams(location.search);

    if (!showManagedWorkflowsFilter) {
      const { managed, ...searchWithoutManaged } = nextSearch;
      return searchWithoutManaged;
    }

    return nextSearch;
  }, [location.search, showManagedWorkflowsFilter]);
  const { data: filtersData } = useWorkflowFiltersOptions(
    ['enabled', 'createdBy', 'tags'],
    showManagedWorkflowsFilter ? 'all' : undefined
  );
  const sortedTags = useMemo(
    () => sortFilterOptionsByLabel(filtersData?.tags ?? []),
    [filtersData?.tags]
  );

  const setSearch = useCallback(
    (newSearch: WorkflowsSearchParams) => {
      const serializedSearch = serializeWorkflowsUrlSearchParams(newSearch);
      void application.navigateToApp(PLUGIN_ID, {
        path: serializedSearch ? `?${serializedSearch}` : '',
        replace: true,
      });
    },
    [application]
  );

  const [showImportFlyout, setShowImportFlyout] = useState(false);

  const navigateToCreateWorkflow = useCallback(() => {
    application.navigateToApp(PLUGIN_ID, { path: '/create' });
  }, [application]);

  const canManageSecrets = useCanManageSecrets();
  const navigateToSecrets = useCallback(() => {
    application.navigateToApp(PLUGIN_ID, { path: APP_PATHS.secrets });
  }, [application]);

  const { data: workflows, isLoading: isLoadingWorkflows } = useWorkflows(search);
  useWorkflowsBreadcrumbs();

  /** Import uses bulk APIs that require both create and update; gate UI to match server authz. */
  const canImportWorkflows = Boolean(canCreateWorkflow && canUpdateWorkflow);
  const addConnectorsMenuItem = useMemo(() => getAddConnectorsMenuItem(application), [application]);
  const isExecutionStatsBarEnabled = featureFlags.useBooleanValue(
    WORKFLOW_EXECUTION_STATS_BAR_SETTING_ID,
    false
  );

  // Check if we should show empty state
  const shouldShowEmptyState = shouldShowWorkflowsEmptyState(workflows, search);
  const shouldShowFilters = !shouldShowEmptyState || showManagedWorkflowsFilter;

  const appMenu = useMemo<AppMenuConfig>(() => {
    const items: AppMenuItemType[] = [];
    if (canImportWorkflows) {
      items.push({
        id: 'importWorkflows',
        order: 1,
        label: i18n.translate('workflows.importWorkflowsButton', {
          defaultMessage: 'Import',
        }),
        iconType: 'download',
        overflow: true,
        run: () => setShowImportFlyout(true),
        testId: 'importWorkflowsButton',
      });
    }
    if (canManageSecrets) {
      items.push({
        id: 'secrets',
        order: 2,
        label: i18n.translate('workflows.secretsMenuItemLabel', { defaultMessage: 'Secrets' }),
        iconType: 'lock',
        overflow: true,
        run: navigateToSecrets,
        testId: 'workflowsSecretsButton',
      });
    }
    if (addConnectorsMenuItem) {
      items.push(addConnectorsMenuItem);
    }

    return {
      // The empty state already offers its own creation entry points, so the header
      // action would only duplicate them. Wait for the first load so it doesn't flash in.
      primaryActionItem:
        canCreateWorkflow && !isLoadingWorkflows && !shouldShowEmptyState
          ? {
              id: 'createWorkflow',
              label: i18n.translate('workflows.createWorkflowButton', {
                defaultMessage: 'Create workflow',
              }),
              iconType: 'plus',
              run: navigateToCreateWorkflow,
              testId: 'createWorkflowButton',
            }
          : undefined,
      items,
    };
  }, [
    addConnectorsMenuItem,
    canCreateWorkflow,
    canImportWorkflows,
    canManageSecrets,
    isLoadingWorkflows,
    navigateToCreateWorkflow,
    navigateToSecrets,
    shouldShowEmptyState,
  ]);

  return (
    <EuiPageTemplate
      offset={0}
      css={{ backgroundColor: euiTheme.colors.backgroundBasePlain }}
      data-test-subj="workflowsPage"
    >
      <AppHeader
        title={i18n.translate('workflows.pageTitle', { defaultMessage: 'Workflows' })}
        menu={appMenu}
        docLink={WORKFLOWS_DOCUMENTATION_URL}
        spacing="compact"
      />
      {/* With no workflows, fill the page so the landing centers below the filters. */}
      <EuiPageTemplate.Section
        restrictWidth={false}
        {...(shouldShowEmptyState
          ? { grow: true, css: styles.fillColumn, contentProps: { css: styles.fillColumn } }
          : {})}
      >
        {shouldShowFilters ? (
          // A plain wrapper keeps the filters at their height in the empty-state flex column.
          <div>
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem>
                <WorkflowSearchField
                  initialValue={search.query || ''}
                  onSearch={(query) => setSearch({ ...search, page: 1, query })}
                />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFilterGroup>
                  <WorkflowsFilterPopover
                    filter="enabled"
                    title={i18n.translate('workflows.management.enabledFilter.title', {
                      defaultMessage: 'Enabled',
                    })}
                    values={filtersData?.enabled || []}
                    selectedValues={search.enabled || []}
                    onSelectedValuesChanged={(newValues) => {
                      const enabled = newValues
                        .map(parseBooleanFilterValue)
                        .filter((value): value is boolean => value !== undefined);

                      setSearch({
                        ...search,
                        page: 1,
                        enabled,
                      });
                    }}
                  />
                </EuiFilterGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFilterGroup>
                  <WorkflowsFilterPopover
                    filter="createdBy"
                    title={i18n.translate('workflows.management.createdByFilter.title', {
                      defaultMessage: 'Created By',
                    })}
                    searchable
                    values={filtersData?.createdBy || []}
                    selectedValues={search.createdBy || []}
                    onSelectedValuesChanged={(newValues) => {
                      setSearch({ ...search, page: 1, createdBy: newValues.map(String) });
                    }}
                  />
                </EuiFilterGroup>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiFilterGroup>
                  <WorkflowsFilterPopover
                    filter="tags"
                    title={i18n.translate('workflows.management.tagsFilter.title', {
                      defaultMessage: 'Tags',
                    })}
                    searchable
                    values={sortedTags}
                    selectedValues={search.tags || []}
                    onSelectedValuesChanged={(newValues) => {
                      setSearch({ ...search, page: 1, tags: newValues.map(String) });
                    }}
                  />
                </EuiFilterGroup>
              </EuiFlexItem>
              {showManagedWorkflowsFilter ? (
                <EuiFlexItem grow={false}>
                  <EuiFilterGroup>
                    <WorkflowsFilterPopover
                      filter="managed"
                      title={i18n.translate('workflows.management.managedFilter.title', {
                        defaultMessage: 'View',
                      })}
                      values={MANAGED_FILTER_OPTIONS}
                      selectedValues={getSelectedManagedFilterValues(search.managed)}
                      onSelectedValuesChanged={(newValues) => {
                        const managed = getManagedFilterValue(
                          newValues as Array<'unmanaged' | 'managed'>
                        );
                        setSearch({ ...search, page: 1, managed });
                      }}
                    />
                  </EuiFilterGroup>
                </EuiFlexItem>
              ) : null}
            </EuiFlexGroup>
            {!shouldShowEmptyState && isExecutionStatsBarEnabled ? (
              <WorkflowExecutionStatsBar height={140} />
            ) : null}
          </div>
        ) : null}

        <div css={shouldShowEmptyState ? styles.centeredEmptyState : undefined}>
          <WorkflowList search={search} setSearch={setSearch} />
        </div>
      </EuiPageTemplate.Section>
      {showImportFlyout ? (
        <ImportWorkflowsFlyout onClose={() => setShowImportFlyout(false)} />
      ) : null}
    </EuiPageTemplate>
  );
}

const styles = {
  fillColumn: css({ display: 'flex', flexDirection: 'column', flexGrow: 1 }),
  centeredEmptyState: css({
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    flexGrow: 1,
  }),
};
