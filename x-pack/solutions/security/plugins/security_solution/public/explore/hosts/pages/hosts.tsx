/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSpacer, EuiWindowEvent } from '@elastic/eui';
import styled from '@emotion/styled';
import { noop } from 'lodash/fp';
import React, { useCallback, useMemo, useRef } from 'react';
import { useParams } from 'react-router-dom';
import type { Filter } from '@kbn/es-query';
import { getEsQueryConfig } from '@kbn/data-plugin/common';
import { LastEventIndexKey } from '@kbn/securitysolution-timeline-search-strategy';

import { entity_analytics_types_EntityType as EntityType } from '@kbn/security-solution-entity-analytics-common';
import { isTab } from '../../../common/utils/accessibility';
import { PageScope } from '../../../data_view_manager/constants';
import { SecurityPageName } from '../../../app/types';
import { LastEventTimeHeader } from '../../components/last_event_time_header';
import { hasMlUserPermissions } from '../../../../common/machine_learning/has_ml_user_permissions';
import { TabNavigation } from '../../../common/components/navigation/tab_navigation';
import { HostsKpiComponent } from '../components/kpi_hosts';
import { SearchWithDataView } from '../../../common/components/search_with_data_view';
import { SecuritySolutionPageWrapper } from '../../../common/components/page_wrapper';
import {
  useGlobalFullScreen,
  useHasFullScreenContent,
} from '../../../common/containers/use_full_screen';
import { useGlobalTime } from '../../../common/containers/use_global_time';
import { useKibana } from '../../../common/lib/kibana';
import { convertToBuildEsQuery } from '../../../common/lib/kuery';
import type { State } from '../../../common/store';
import { inputsSelectors } from '../../../common/store';
import { SpyRoute } from '../../../common/utils/route/spy_routes';
import { useMlCapabilities } from '../../../common/components/ml/hooks/use_ml_capabilities';
import { Display } from './display';
import { HostsTabs } from './hosts_tabs';
import { navTabsHosts } from './nav_tabs';
import * as i18n from './translations';
import { hostsModel, hostsSelectors } from '../store';
import { generateSeverityFilter } from '../store/helpers';
import { HostsTableType } from '../store/model';
import {
  onTimelineTabKeyPressed,
  resetKeyboardFocus,
} from '../../../timelines/components/timeline/helpers';
import { useDeepEqualSelector } from '../../../common/hooks/use_selector';
import { useInvalidFilterQuery } from '../../../common/hooks/use_invalid_filter_query';
import { ID } from '../containers/hosts';
import { EmptyPrompt } from '../../../common/components/empty_prompt';
import { useLicense } from '../../../common/hooks/use_license';
import { useDataView } from '../../../data_view_manager/hooks/use_data_view';
import { useSelectedPatterns } from '../../../data_view_manager/hooks/use_selected_patterns';
import { PageLoader } from '../../../common/components/page_loader';

/**
 * Need a 100% height here to account for the graph/analyze tool, which sets no explicit height parameters, but fills the available space.
 */
const StyledFullHeightContainer = styled.div`
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
`;

const HostsComponent = () => {
  const containerElement = useRef<HTMLDivElement | null>(null);
  const getGlobalFiltersQuerySelector = useMemo(
    () => inputsSelectors.globalFiltersQuerySelector(),
    []
  );
  const getGlobalQuerySelector = useMemo(() => inputsSelectors.globalQuerySelector(), []);
  const query = useDeepEqualSelector(getGlobalQuerySelector);
  const globalFilters = useDeepEqualSelector(getGlobalFiltersQuerySelector);

  const getHostRiskScoreFilterQuerySelector = useMemo(
    () => hostsSelectors.hostRiskScoreSeverityFilterSelector(),
    []
  );
  const severitySelection = useDeepEqualSelector((state: State) =>
    getHostRiskScoreFilterQuerySelector(state, hostsModel.HostsType.page)
  );

  const { to, from, deleteQuery, setQuery, isInitializing } = useGlobalTime();
  const { globalFullScreen } = useGlobalFullScreen();
  const hasFullScreenContent = useHasFullScreenContent();
  const capabilities = useMlCapabilities();
  const { uiSettings, docLinks } = useKibana().services;
  const { tabName } = useParams<{ tabName: string }>();
  const tabsFilters: Filter[] = React.useMemo(() => {
    if (tabName === HostsTableType.events) {
      return [...globalFilters];
    }

    if (tabName === HostsTableType.risk) {
      const severityFilter = generateSeverityFilter(severitySelection, EntityType.host);
      return [...globalFilters, ...severityFilter];
    }

    return globalFilters;
  }, [globalFilters, severitySelection, tabName]);

  const { dataView, status } = useDataView(PageScope.explore);
  const selectedPatterns = useSelectedPatterns(dataView);
  const indicesExist = dataView.hasMatchedIndices();

  const [globalFilterQuery, kqlError] = useMemo(
    () =>
      convertToBuildEsQuery({
        config: getEsQueryConfig(uiSettings),
        dataView,
        queries: [query],
        filters: globalFilters,
      }),
    [uiSettings, dataView, query, globalFilters]
  );
  const [tabsFilterQuery] = useMemo(
    () =>
      convertToBuildEsQuery({
        config: getEsQueryConfig(uiSettings),
        dataView,
        queries: [query],
        filters: tabsFilters,
      }),
    [uiSettings, dataView, query, tabsFilters]
  );

  useInvalidFilterQuery({
    id: ID,
    filterQuery: globalFilterQuery,
    kqlError,
    query,
    startDate: from,
    endDate: to,
  });

  const isEnterprisePlus = useLicense().isEnterprise();

  const onSkipFocusBeforeEventsTable = useCallback(() => {
    containerElement.current
      ?.querySelector<HTMLButtonElement>('.inspectButtonComponent:last-of-type')
      ?.focus();
  }, [containerElement]);

  const onSkipFocusAfterEventsTable = useCallback(() => {
    resetKeyboardFocus();
  }, []);

  const onKeyDown = useCallback(
    (keyboardEvent: React.KeyboardEvent) => {
      if (isTab(keyboardEvent)) {
        onTimelineTabKeyPressed({
          containerElement: containerElement.current,
          keyboardEvent,
          onSkipFocusBeforeEventsTable,
          onSkipFocusAfterEventsTable,
        });
      }
    },
    [containerElement, onSkipFocusBeforeEventsTable, onSkipFocusAfterEventsTable]
  );

  if (status === 'pristine') {
    return <PageLoader />;
  }

  return (
    <>
      {indicesExist ? (
        <StyledFullHeightContainer onKeyDown={onKeyDown} ref={containerElement}>
          <EuiWindowEvent event="resize" handler={noop} />

          <SecuritySolutionPageWrapper noPadding={globalFullScreen}>
            {/* Must stay a direct child of the page wrapper: CSS sticky is confined to its parent's height. */}
            {!hasFullScreenContent && (
              <LastEventTimeHeader
                title={i18n.PAGE_TITLE}
                docLink={docLinks.links.securitySolution.entityAnalytics.explore.hostsPage}
                indexKey={LastEventIndexKey.hosts}
                indexNames={selectedPatterns}
              />
            )}
            <Display show={!globalFullScreen && !hasFullScreenContent}>
              <SearchWithDataView dataView={dataView} scope={PageScope.explore} />

              <EuiSpacer size="l" />

              <HostsKpiComponent from={from} to={to} />

              <EuiSpacer />

              <TabNavigation
                navTabs={navTabsHosts({
                  hasMlUserPermissions: hasMlUserPermissions(capabilities),
                  isEnterprise: isEnterprisePlus,
                })}
              />

              <EuiSpacer />
            </Display>

            <HostsTabs
              deleteQuery={deleteQuery}
              to={to}
              filterQuery={tabsFilterQuery}
              isInitializing={isInitializing}
              indexNames={selectedPatterns}
              setQuery={setQuery}
              from={from}
              type={hostsModel.HostsType.page}
            />
          </SecuritySolutionPageWrapper>
        </StyledFullHeightContainer>
      ) : (
        <EmptyPrompt />
      )}

      <SpyRoute pageName={SecurityPageName.hosts} />
    </>
  );
};
HostsComponent.displayName = 'HostsComponent';

export const Hosts = React.memo(HostsComponent);
