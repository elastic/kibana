/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';
import { Redirect, useHistory, useLocation } from 'react-router-dom';
import { EuiSpacer } from '@elastic/eui';

import { Routes, Route } from '@kbn/shared-ux-router';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { AppHeader, type AppHeaderTab } from '@kbn/app-header';
import type { DataSetWithName, DataSource } from '../common';
import { mainTranslations } from './main_i18n';
import { DataSourcesTabContent } from './data_sources_tab_content';
import { DatasetsTabContent } from './datasets_tab_content';
import { CreateDatasetWizardPage } from './create_dataset_wizard';
import type { DataFederationKibanaServices } from './types';
import { useLoadList } from './use_load_list';

import {
  CLONE_DATASET_PATH,
  CREATE_DATASET_PATH,
  DATASETS_DATA_SOURCE_PARAM,
  DATASETS_PATH,
  DATA_SOURCES_PATH,
  EDIT_DATASET_PATH,
  findDatasetByRouteParam,
  // USAGE_PATH,
  isDatasetWizardPath,
} from './app_paths';
// Usage stats page is parked until the dashboard entry point is ready.
// import { UsageStatisticsPage } from './usage_statistics_page';

export const Main: FunctionComponent = () => {
  const {
    services: { dataSourcesClient, datasetsClient, docLinks },
  } = useKibana<DataFederationKibanaServices>();

  const dataFederationLinks = docLinks.links.dataFederation;

  const history = useHistory();
  const { pathname, search } = useLocation();
  const datasetsDataSourceFilter =
    new URLSearchParams(search).get(DATASETS_DATA_SOURCE_PARAM) ?? undefined;

  const { items: dataSources, reload: reloadDataSources } = useLoadList<DataSource>(
    useCallback(async () => await dataSourcesClient.get(), [dataSourcesClient])
  );

  const {
    items: dataSets,
    hasLoaded: hasLoadedDataSets,
    reload: reloadDataSets,
  } = useLoadList<DataSetWithName>(
    useCallback(async () => await datasetsClient.get(), [datasetsClient])
  );

  const [disabledDataSourceNames, setDisabledDataSourceNames] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const onDataSourceEnabledChange = useCallback((name: string, enabled: boolean) => {
    setDisabledDataSourceNames((current) => {
      const next = new Set(current);
      if (enabled) {
        next.delete(name);
      } else {
        next.add(name);
      }
      return next;
    });
  }, []);

  const isWizardPath = isDatasetWizardPath(pathname);
  // const isUsagePath = pathname === USAGE_PATH;
  // const showMainHeader = !isWizardPath && !isUsagePath;
  const showMainHeader = !isWizardPath;
  const selectedTabId = useMemo<'datasets' | 'data_sources'>(() => {
    return pathname.startsWith(DATA_SOURCES_PATH) ? 'data_sources' : 'datasets';
  }, [pathname]);
  const onTabClick = useCallback(
    (id: 'datasets' | 'sources') => {
      history.push(id === 'sources' ? DATA_SOURCES_PATH : DATASETS_PATH);
    },
    [history]
  );

  const tabs = useMemo<AppHeaderTab[]>(
    () => [
      {
        id: 'datasets',
        label: mainTranslations.tabs.sets,
        isSelected: selectedTabId === 'datasets',
        onClick: () => onTabClick('datasets'),
        'data-test-subj': 'dataFederationDatasetsTab',
      },
      {
        id: 'sources',
        label: mainTranslations.tabs.sources,
        isSelected: selectedTabId === 'data_sources',
        onClick: () => onTabClick('sources'),
        'data-test-subj': 'dataFederationDataSourcesTab',
      },
    ],
    [onTabClick, selectedTabId]
  );

  return (
    <>
      {showMainHeader && (
        <>
          <AppHeader
            title={mainTranslations.pageTitle}
            badges={[{ label: mainTranslations.experimental }]}
            tabs={tabs}
            description={mainTranslations.pageDescription}
            spacing="bleed"
            docLink={dataFederationLinks.overview}
            menu={{
              primaryActionItem: {
                id: 'usage',
                label: mainTranslations.usageLink,
                iconType: 'productDashboard',
                // run: () => history.push(USAGE_PATH),
                run: () => {},
                disableButton: true,
                tooltipContent: mainTranslations.usageComingSoon,
              },
              items: [
                {
                  id: 'quickstart',
                  label: mainTranslations.quickstartLink,
                  iconType: 'rocket',
                  href: dataFederationLinks.quickstart,
                  target: '_blank',
                  overflow: true,
                  order: 3,
                },
              ],
            }}
          />
          <EuiSpacer size="l" />
        </>
      )}

      <Routes>
        <Route
          exact
          path={CREATE_DATASET_PATH}
          render={() => (
            <CreateDatasetWizardPage
              dataSources={dataSources}
              existingDataSetNames={dataSets.map((ds) => ds.name)}
              loadDataSets={reloadDataSets}
              loadDataSources={reloadDataSources}
            />
          )}
        />
        <Route
          exact
          path={EDIT_DATASET_PATH}
          render={({ match }) => {
            const initialDataSet = findDatasetByRouteParam(dataSets, match.params.datasetName);
            if (!hasLoadedDataSets) {
              return null;
            }
            if (!initialDataSet) {
              return <Redirect to={DATASETS_PATH} />;
            }
            return (
              <CreateDatasetWizardPage
                key={`edit:${initialDataSet.name}`}
                initialDataSet={initialDataSet}
                dataSources={dataSources}
                existingDataSetNames={dataSets.map((ds) => ds.name)}
                loadDataSets={reloadDataSets}
                loadDataSources={reloadDataSources}
              />
            );
          }}
        />
        <Route
          exact
          path={CLONE_DATASET_PATH}
          render={({ match }) => {
            const sourceDataSet = findDatasetByRouteParam(dataSets, match.params.datasetName);
            if (!hasLoadedDataSets) {
              return null;
            }
            if (!sourceDataSet) {
              return <Redirect to={DATASETS_PATH} />;
            }
            return (
              // Distinct from the edit key so navigating between edit and clone of the same
              // dataset remounts the wizard instead of keeping the edit form state.
              <CreateDatasetWizardPage
                key={`clone:${sourceDataSet.name}`}
                cloneFromDataSet={sourceDataSet}
                dataSources={dataSources}
                existingDataSetNames={dataSets.map((ds) => ds.name)}
                loadDataSets={reloadDataSets}
                loadDataSources={reloadDataSources}
              />
            );
          }}
        />
        <Route
          exact
          path={DATASETS_PATH}
          render={() => (
            <DatasetsTabContent
              // Remount when the link target changes so the filter is re-initialized from the URL.
              key={datasetsDataSourceFilter ?? ''}
              initialDataSource={datasetsDataSourceFilter}
              dataSources={dataSources}
              dataSets={dataSets}
              loadDataSets={reloadDataSets}
              disabledDataSourceNames={disabledDataSourceNames}
            />
          )}
        />
        <Route
          exact
          path={DATA_SOURCES_PATH}
          render={() => (
            <DataSourcesTabContent
              dataSources={dataSources}
              dataSets={dataSets}
              loadDataSources={reloadDataSources}
              disabledDataSourceNames={disabledDataSourceNames}
              onDataSourceEnabledChange={onDataSourceEnabledChange}
            />
          )}
        />
        {/* <Route exact path={USAGE_PATH} render={() => <UsageStatisticsPage />} /> */}
        <Redirect exact from="/" to={DATASETS_PATH} />
        <Redirect to={DATASETS_PATH} />
      </Routes>
    </>
  );
};
