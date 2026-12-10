/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPageTemplate,
  EuiSpacer,
  EuiTab,
  EuiTabs,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { Redirect, useHistory, useParams } from 'react-router-dom';
import { NightshiftAppHeader, type AppHeaderAction } from '../../components/app_header';
import { useAgentConnectors } from '../../data/sandbox_connectors/use_agent_connectors';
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
// The flyout Settings opens to add a connector, opened here in place.
const AddConnectorFlyout = React.lazy(() =>
  import('../../components/entities/sandbox_connector/add_connector_flyout').then((module) => ({
    default: module.AddConnectorFlyout,
  }))
);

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

export function KnowledgePage(): React.ReactElement {
  const { application } = useKibana().services;
  const { tab } = useParams<{ tab?: string }>();
  const history = useHistory();
  const availability = useKnowledgeTabsAvailability();
  const sectionPaddingSize = usePageSectionPaddingSize();
  const giveContext = useGiveContextAction();
  const { hasConnectorsAllPrivileges, canEditAgent } = useAgentConnectors();
  const canAddConnector = hasConnectorsAllPrivileges && canEditAgent;
  const [isConnecting, setIsConnecting] = useState(false);
  // The same actions as Teams: "Give context" beside the title's other actions, and the page's
  // main action (here "Connect a source") as the primary one.
  const connectSource = useMemo<AppHeaderAction | undefined>(
    () =>
      canAddConnector
        ? {
            id: 'nightshiftKnowledgeConnectSource',
            label: i18n.translate('xpack.nightshift.knowledgePage.connectSource', {
              defaultMessage: 'Connect a source',
            }),
            iconType: 'plus',
            testId: 'nightshiftKnowledgeConnectSource',
            onClick: () => setIsConnecting(true),
          }
        : undefined,
    [canAddConnector]
  );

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

  return (
    <>
      <NightshiftAppHeader
        page="knowledge"
        primaryAction={connectSource}
        actions={giveContext ? [giveContext] : undefined}
      />
      <EuiPageTemplate.Section
        component="div"
        color="transparent"
        restrictWidth={false}
        paddingSize={sectionPaddingSize}
      >
        {/* In the page section, under the title row, as on Detections. */}
        <EuiTabs size="m">
          {visibleTabs.map((id) => (
            <EuiTab
              key={id}
              isSelected={tab === id}
              href={application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: `/knowledge/${id}` })}
              onClick={(event: React.MouseEvent) => {
                event.preventDefault();
                history.push(`/knowledge/${id}`);
              }}
              {...(id === 'decision_trees' && {
                append: <EuiIcon type="code" size="s" aria-hidden />,
              })}
              data-test-subj={`nightshiftKnowledgeTab-${id}`}
            >
              {KNOWLEDGE_TAB_LABELS[id]}
            </EuiTab>
          ))}
        </EuiTabs>
        <EuiSpacer size="m" />
        <React.Suspense fallback={<KnowledgeLoadingSpinner />}>
          {tab === 'knowledge_indicators' && <KnowledgeIndicatorsTab />}
          {tab === 'wiki' && <WikiTab />}
          {tab === 'memory' && <MemoryTab />}
          {tab === 'decision_trees' && <DecisionTreesTab />}
        </React.Suspense>
      </EuiPageTemplate.Section>
      {isConnecting && canAddConnector ? (
        <React.Suspense fallback={null}>
          <AddConnectorFlyout onClose={() => setIsConnecting(false)} />
        </React.Suspense>
      ) : null}
    </>
  );
}
