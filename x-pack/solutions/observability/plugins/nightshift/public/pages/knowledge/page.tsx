/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLoadingSpinner, EuiPageTemplate } from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { Redirect, useHistory, useParams } from 'react-router-dom';
import { NightshiftAppHeader, type NightshiftAppHeaderProps } from '../../components/app_header';
import { usePageSectionPaddingSize } from '../../hooks/use_is_mobile';
import { useKibana } from '../../hooks/use_kibana';
import { useGiveContextAction } from './use_give_context_action';
import { useKnowledgeTabsAvailability } from './hooks/use_knowledge_tabs_availability';
import {
  getVisibleKnowledgeTabs,
  getDefaultKnowledgeTab,
  isKnowledgeTabId,
  KNOWLEDGE_TAB_LABELS,
  OLD_OWNERSHIP_TAB,
} from './knowledge_tabs';
import { TEAMS_PATH } from '../../common/ownership_urls';
const KnowledgeIndicatorsTab = React.lazy(() =>
  import('./knowledge_indicators/tab').then((module) => ({
    default: module.KnowledgeIndicatorsTab,
  }))
);
const WikiTab = React.lazy(() =>
  import('./wiki/tab').then((module) => ({ default: module.WikiTab }))
);
const MemoryTab = React.lazy(() =>
  import('./memory/tab').then((module) => ({ default: module.MemoryTab }))
);
const DecisionTreesTab = React.lazy(() =>
  import('./decision_trees/tab').then((module) => ({ default: module.DecisionTreesTab }))
);

export type KnowledgePageHeaderProps = Pick<
  NightshiftAppHeaderProps,
  'onSourcesClick' | 'sourcesHref'
>;

// Centred in the space the tab content will take, so the page doesn't jump when it loads.
const KnowledgeLoadingSpinner = () => (
  <EuiFlexGroup justifyContent="center" alignItems="center" css={{ minHeight: 320 }}>
    <EuiFlexItem grow={false}>
      <EuiLoadingSpinner size="xl" data-test-subj="nightshiftKnowledgePageLoading" />
    </EuiFlexItem>
  </EuiFlexGroup>
);

const KnowledgePageLoading = () => (
  <EuiPageTemplate.Section
    component="div"
    color="transparent"
    restrictWidth={false}
    paddingSize={usePageSectionPaddingSize()}
  >
    <KnowledgeLoadingSpinner />
  </EuiPageTemplate.Section>
);

export function KnowledgePage({
  headerProps,
}: {
  headerProps: KnowledgePageHeaderProps;
}): React.ReactElement {
  const { application } = useKibana().services;
  const { tab } = useParams<{ tab?: string }>();
  const history = useHistory();
  const availability = useKnowledgeTabsAvailability();
  const sectionPaddingSize = usePageSectionPaddingSize();
  const giveContext = useGiveContextAction();

  if (tab === OLD_OWNERSHIP_TAB) {
    return <Redirect to={TEAMS_PATH} />;
  }

  if (tab && isKnowledgeTabId(tab) && availability[tab].isLoading) {
    return <KnowledgePageLoading />;
  }

  const isVisibleRequestedTab =
    tab !== undefined && isKnowledgeTabId(tab) && availability[tab].isEnabled;

  if (!isVisibleRequestedTab) {
    const defaultTab = getDefaultKnowledgeTab(availability);
    if (defaultTab === 'loading') {
      return <KnowledgePageLoading />;
    }

    return <Redirect to={defaultTab ? `/knowledge/${defaultTab}` : '/'} />;
  }

  const visibleTabs = getVisibleKnowledgeTabs(availability);
  const tabs = visibleTabs.map((id) => ({
    id,
    label: KNOWLEDGE_TAB_LABELS[id],
    isSelected: tab === id,
    ...(id === 'decision_trees' && { badge: { iconType: 'code' } }),
    href: application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: `/knowledge/${id}` }),
    onClick: (event?: React.MouseEvent) => {
      event?.preventDefault();
      history.push(`/knowledge/${id}`);
    },
    'data-test-subj': `nightshiftKnowledgeTab-${id}`,
  }));

  return (
    <>
      <NightshiftAppHeader
        {...headerProps}
        page="knowledge"
        tabs={tabs}
        actions={giveContext ? [giveContext] : undefined}
      />
      <EuiPageTemplate.Section
        component="div"
        color="transparent"
        restrictWidth={false}
        paddingSize={sectionPaddingSize}
      >
        <React.Suspense fallback={<KnowledgeLoadingSpinner />}>
          {tab === 'knowledge_indicators' && <KnowledgeIndicatorsTab />}
          {tab === 'wiki' && <WikiTab />}
          {tab === 'memory' && <MemoryTab />}
          {tab === 'decision_trees' && <DecisionTreesTab />}
        </React.Suspense>
      </EuiPageTemplate.Section>
    </>
  );
}
