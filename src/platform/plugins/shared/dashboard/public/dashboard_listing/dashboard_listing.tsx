/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useParams, useHistory } from 'react-router-dom';
import { i18n } from '@kbn/i18n';

import { I18nProvider } from '@kbn/i18n-react';
import { useExecutionContext } from '@kbn/kibana-react-plugin/public';
import { QueryClientProvider } from '@kbn/react-query';
import type { EmbeddableEditorBreadcrumb } from '@kbn/embeddable-plugin/public';

import { AppHeader } from '@kbn/app-header';
import type { AppHeaderTab } from '@kbn/app-header';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { KibanaContentListPage } from '@kbn/content-list-page';
import { KibanaSectionErrorBoundary } from '@kbn/shared-ux-error-boundary';
import { coreServices } from '../services/kibana_services';
import { dashboardQueryClient } from '../services/dashboard_query_client';
import { DASHBOARD_APP_ID, LANDING_PAGE_PATH } from '../../common/page_bundle_constants';
import { getDashboardsTab } from './get_dashboards_tab';
import type { DashboardListingProps } from './types';
import { openImportDashboardJsonFlyout } from './import_json/open_import_dashboard_json_flyout';
import { importDashboardJsonStrings } from './import_json/_import_dashboard_json_strings';
import { getDashboardCapabilities } from '../utils/get_dashboard_capabilities';
import { confirmCreateWithUnsaved } from './confirm_overlays';
import { getDashboardBackupService } from '../services/dashboard_api_services';

const dashboardListingTitle = i18n.translate('dashboard.listing.title', {
  defaultMessage: 'Dashboards',
});

export const DashboardListing = ({
  children,
  initialFilter,
  goToDashboard,
  getDashboardUrl,
  useSessionStorageIntegration,
  getTabs,
}: DashboardListingProps) => {
  useExecutionContext(coreServices.executionContext, {
    type: 'application',
    page: 'list',
  });

  const history = useHistory();
  const { activeTab: activeTabParam } = useParams<{ activeTab?: string }>();

  const [importRefreshSignal, setImportRefreshSignal] = useState(false);
  const registeredTabs = useMemo(() => getTabs?.() ?? [], [getTabs]);

  const dashboardsTab = useMemo(
    () =>
      getDashboardsTab({
        goToDashboard,
        getDashboardUrl,
        useSessionStorageIntegration,
        initialFilter,
        importRefreshSignal,
      }),
    [
      goToDashboard,
      getDashboardUrl,
      useSessionStorageIntegration,
      initialFilter,
      importRefreshSignal,
    ]
  );
  const tabs = useMemo(() => [dashboardsTab, ...registeredTabs], [dashboardsTab, registeredTabs]);
  // Must resolve to an existing tab: `ActiveTab` throws on an unknown id
  const activeTab = tabs.find((tab) => tab.id === activeTabParam) ?? dashboardsTab;
  const { id: activeTabId, title: activeTabTitle, pageDataTestSubject } = activeTab;

  const changeActiveTab = useCallback(
    (tabId: string) => {
      // keep the global state (`_g`) in the URL, but not tab specific params like `filter`
      const globalState = history.location.search
        .replace(/^\?/, '')
        .split('&')
        .find((param) => param.startsWith('_g='));
      history.push({ pathname: `/list/${tabId}`, search: globalState ? `?${globalState}` : '' });
    },
    [history]
  );

  const headerTabs = useMemo<AppHeaderTab[]>(
    () =>
      tabs.map((tab) => ({
        id: tab.id,
        label: tab.title,
        isSelected: tab.id === activeTabId,
        onClick: () => changeActiveTab(tab.id),
      })),
    [tabs, activeTabId, changeActiveTab]
  );

  const getBreadcrumbs = useCallback(
    (appId: string): EmbeddableEditorBreadcrumb[] => {
      const dashboardBreadcrumb = {
        text: dashboardListingTitle,
        href: coreServices.application.getUrlForApp(appId, {
          path: `#${LANDING_PAGE_PATH}`,
        }),
      };

      if (activeTabId === DASHBOARD_APP_ID) {
        return [dashboardBreadcrumb];
      }

      return [
        dashboardBreadcrumb,
        {
          text: activeTabTitle,
          href: coreServices.application.getUrlForApp(appId, {
            path: `#${LANDING_PAGE_PATH}/${activeTabId}`,
          }),
        },
      ];
    },
    [activeTabId, activeTabTitle]
  );

  const registeredContentTabs = useMemo(
    () => registeredTabs.map(({ id, load }) => ({ id, load: () => load({ getBreadcrumbs }) })),
    [registeredTabs, getBreadcrumbs]
  );
  const contentTabs = useMemo(
    () => [dashboardsTab, ...registeredContentTabs],
    [dashboardsTab, registeredContentTabs]
  );

  const onImportSuccess = useCallback(
    (id: string, title: string) => {
      // Only refresh the Dashboards table: importing a dashboard should not affect other registered tabs.
      if (activeTabId === DASHBOARD_APP_ID) {
        setImportRefreshSignal((signal) => !signal);
      }
      coreServices.notifications.toasts.addSuccess(
        importDashboardJsonStrings.getSuccessToast(title)
      );
    },
    [activeTabId]
  );

  const createDashboardAction = useCallback(() => {
    if (useSessionStorageIntegration && getDashboardBackupService().dashboardHasUnsavedEdits()) {
      confirmCreateWithUnsaved(() => {
        getDashboardBackupService().clearState();
        goToDashboard();
      }, goToDashboard);
      return;
    }
    goToDashboard();
  }, [goToDashboard, useSessionStorageIntegration]);

  const appMenu = useMemo<AppMenuConfig | undefined>(() => {
    const { createNew } = getDashboardCapabilities();
    const secondaryCreateActions = registeredTabs.flatMap(({ id, createAction }) =>
      createAction
        ? [
            {
              id: `create_${id}`,
              order: createAction.order,
              label: createAction.label,
              iconType: createAction.iconType,
              testId: `create_${id}_button`,
              run: () => createAction.create(`#${LANDING_PAGE_PATH}/${id}`),
            },
          ]
        : []
    );

    return {
      primaryActionItem: createNew
        ? {
            id: 'createDashboard',
            testId: 'dashboardListingCreateButton',
            iconType: 'plus',
            label: i18n.translate('dashboard.listing.createButtonLabel', {
              defaultMessage: 'Create dashboard',
            }),
            run: () => createDashboardAction(),
            popoverWidth: 200,
            splitButtonProps:
              secondaryCreateActions.length > 0
                ? {
                    secondaryButtonAriaLabel: i18n.translate(
                      'dashboard.listing.createMoreActionsButtonAriaLabel',
                      {
                        defaultMessage: 'Create more dashboard content',
                      }
                    ),
                    items: secondaryCreateActions,
                  }
                : undefined,
          }
        : undefined,
      items: createNew
        ? [
            {
              id: 'importDashboardJson',
              order: 0,
              label: i18n.translate('dashboard.listing.importDashboardButtonLabel', {
                defaultMessage: 'Import dashboard',
              }),
              iconType: 'upload',
              testId: 'dashboardListingImportButton',
              run: (params) => {
                openImportDashboardJsonFlyout({
                  onImportSuccess,
                  returnFocus: params?.returnFocus,
                });
              },
            },
          ]
        : [],
    };
  }, [onImportSuccess, createDashboardAction, registeredTabs]);

  return (
    <I18nProvider>
      <QueryClientProvider client={dashboardQueryClient}>
        {children}
        <AppHeader title={dashboardListingTitle} tabs={headerTabs} menu={appMenu} />
        <KibanaContentListPage data-test-subj={pageDataTestSubject}>
          <KibanaContentListPage.Section aria-label={activeTabTitle}>
            <KibanaSectionErrorBoundary key={activeTabId} sectionName={activeTabTitle}>
              <KibanaContentListPage.ActiveTab tabs={contentTabs} activeTabId={activeTabId} />
            </KibanaSectionErrorBoundary>
          </KibanaContentListPage.Section>
        </KibanaContentListPage>
      </QueryClientProvider>
    </I18nProvider>
  );
};

// eslint-disable-next-line import/no-default-export
export default DashboardListing;
