/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiSpacer,
} from '@elastic/eui';
import type { AppHeaderBadge, AppHeaderMenu, AppHeaderTab } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { Route, Routes } from '@kbn/shared-ux-router';
import { css } from '@emotion/react';
import React, { useEffect, useMemo, useState } from 'react';
import { Redirect, useHistory, useLocation, useParams, useRouteMatch } from 'react-router-dom';
import { isDreamingOn } from '../../../common/dreaming';
import { CONTEXT_ENGINE_UI_EBT } from '../../../common/telemetry';
import {
  AiIndexCreatedCallout,
  AutomationsSection,
  ConnectAgentPanel,
  FailedAutomationRunsCallout,
  KnowledgeDocumentsChartPanel,
  LearnMorePanel,
  ManageAutomationsLink,
  OverviewStatCards,
  RECENT_KNOWLEDGE_DOCUMENTS_QUERY,
  RecentKnowledgeDocumentsPanel,
  SourcesPanel,
} from '../components/ai_index_detail';
import { buildAiIndexOnboardingPrompt } from '../components/ai_index_detail/onboarding_prompt';
import { ReviewItemsPanel } from '../components/ai_index_detail/review_items/review_items_panel';
import { SettingsTab } from '../components/ai_index_detail/settings';
import { SETUP_WIZARD_STEPS, SetupWizard } from '../components/ai_index_detail/setup_wizard';
import { KnowledgeDocumentsPanel } from '../components/ki';
import { useAiIndex } from '../hooks/use_ai_index';
import { useAgentConnection } from '../hooks/use_agent_connection';
import { useChatAgents } from '../hooks/use_chat_agents';
import { useSetupPoll } from '../hooks/use_setup_poll';
import { useAiIndexDestLinks } from '../hooks/use_ai_index_dest_links';
import { useAiIndexDreaming } from '../hooks/use_ai_index_dreaming';
import { useAiIndexSpend } from '../hooks/use_ai_index_spend';
import { useAiIndexOverviewSections } from '../hooks/use_ai_index_overview_sections';
import { useContextEngineBreadcrumbs } from '../hooks/use_context_engine_breadcrumbs';
import { useKibanaUrl } from '../hooks/use_kibana_url';
import { useListKi } from '../hooks/use_list_ki';
import { useMemoryEnabled } from '../hooks/use_memory_enabled';
import { useNavigation } from '../hooks/use_navigation';
import { useReviewItems } from '../hooks/use_review_items';
import { useReviewItemsAccess } from '../hooks/use_review_items_access';
import { useSetupWizard } from '../hooks/use_setup_wizard';
import { useSetupWizardEnabled } from '../hooks/use_setup_wizard_enabled';
import { useSetupWizardProgress } from '../hooks/use_setup_wizard_progress';
import { getVisibleAutomations, getVisibleWorkflowIds } from '../utils/visible_automations';
import {
  ContextEngineSubPageHeader,
  contextEngineBackDestinationLabel,
} from '../layout/context_engine_page_header';
import {
  ContextEnginePageSection,
  ContextEnginePageTemplate,
} from '../layout/context_engine_page_template';
import {
  CONTEXT_ENGINE_PATHS,
  getAiIndexDetailPath,
  getAiIndexSourcesPath,
  getAiIndexKnowledgeDocumentsPath,
  getAiIndexReviewItemsPath,
  getAiIndexSettingsPath,
} from '../paths';
import type { AiIndexCreatedLocationState } from '../ai_index_created_location_state';

// Flex items don't shrink below their content, so a long title or type name would push the
// chart off screen.
const shrinkableFlexItemStyle = css({ minWidth: 0 });

const managedBadgeLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.managedBadge', {
  defaultMessage: 'Managed',
});

const overviewTabLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.tabs.overview', {
  defaultMessage: 'Overview',
});

const sourcesTabLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.tabs.sources', {
  defaultMessage: 'Sources',
});

const knowledgeIndicatorsTabLabel = i18n.translate(
  'xpack.contextEngine.aiIndexDetail.tabs.knowledgeIndicators',
  {
    defaultMessage: 'Knowledge documents',
  }
);

const reviewItemsTabLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.tabs.reviewItems', {
  defaultMessage: 'Review items',
});

const settingsTabLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.tabs.settings', {
  defaultMessage: 'Settings',
});

const discoverLinkLabel = i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.discoverLink', {
  defaultMessage: 'Open in Discover',
});

export const AiIndexDetailPage = () => {
  const { id } = useParams<{ id: string }>();
  const location = useLocation<AiIndexCreatedLocationState | undefined>();
  const history = useHistory<AiIndexCreatedLocationState | undefined>();
  const { aiIndex, isLoading, error, refetch } = useAiIndex(id);
  const { discoverHref, indexManagementHref } = useAiIndexDestLinks(aiIndex?.dest);
  const { createContextEngineUrl, navigateToContextEngine } = useNavigation();
  const isMemoryEnabled = useMemoryEnabled();
  const isSourcesTab =
    useRouteMatch({ path: CONTEXT_ENGINE_PATHS.detailSources, exact: true }) !== null;
  const isKnowledgeIndicatorsTab =
    useRouteMatch({
      path: [
        CONTEXT_ENGINE_PATHS.detailKnowledgeDocuments,
        CONTEXT_ENGINE_PATHS.detailKnowledgeDocument,
      ],
      exact: true,
    }) !== null;
  const isReviewItemsTab =
    useRouteMatch({ path: CONTEXT_ENGINE_PATHS.detailReviewItems, exact: true }) !== null;
  const isSettingsTab =
    useRouteMatch({
      path: CONTEXT_ENGINE_PATHS.detailSettings,
      exact: true,
    }) !== null;
  const isOverviewTab =
    !isSourcesTab && !isKnowledgeIndicatorsTab && !isReviewItemsTab && !isSettingsTab;
  const { canShow: canShowReviewItems } = useReviewItemsAccess();
  const { dreaming, isLoading: isDreamingLoading } = useAiIndexDreaming(aiIndex?.id ?? '', {
    enabled: canShowReviewItems && aiIndex !== undefined,
  });
  const showReviewItemsTab = canShowReviewItems && isDreamingOn(dreaming);
  const { total: reviewItemsTotal } = useReviewItems(aiIndex?.id, { enabled: showReviewItemsTab });
  const resolvedAiIndexId = aiIndex?.id ?? id ?? '';

  const [showCreatedCallout, setShowCreatedCallout] = useState(
    () => location.state?.aiIndexCreated === true
  );
  // Hide the callout as soon as the user adds a source.
  useEffect(() => {
    if (showCreatedCallout && aiIndex && aiIndex.sources.length > 0) {
      setShowCreatedCallout(false);
    }
  }, [aiIndex, showCreatedCallout]);

  // Remove aiIndexCreated from location state after it has been shown
  useEffect(() => {
    if (!location.state?.aiIndexCreated) {
      return;
    }

    history.replace({ ...location, state: undefined });
  }, [location, history]);

  const {
    summary,
    isLoading: isKiSummaryLoading,
    isPreviousData: isKiSummaryPreviousData,
    error: kiSummaryError,
    refetch: refetchKiSummary,
  } = useListKi({
    // The URL id, so the summary loads in parallel with the AI index instead of after it.
    aiIndexId: id,
    ...RECENT_KNOWLEDGE_DOCUMENTS_QUERY,
    // No toast for an AI index that does not exist: the page shows that error.
    notifyOnError: aiIndex !== undefined,
  });

  // `useListKi` keeps the previous AI index's response while this one loads.
  const isKiSummaryPending = isKiSummaryLoading || (isKiSummaryPreviousData && !kiSummaryError);
  const hasLoadedKiSummary = aiIndex !== undefined && !isKiSummaryPending;
  const hasKnowledgeIndicators = hasLoadedKiSummary && !kiSummaryError && summary.total > 0;
  const showKnowledgeIndicatorsTabInHeader = isKnowledgeIndicatorsTab || hasKnowledgeIndicators;

  // Only the Settings tab shows the spend panel, so no other tab keeps the spend query polling.
  const { spend, error: spendError } = useAiIndexSpend(aiIndex?.id, { enabled: isSettingsTab });
  const hasRetainedSpend =
    (spend?.workflows.length ?? 0) > 0 || spend?.other_workflows !== undefined;
  // Latched per AI index: the mounted panel retries the query, which clears the error again and
  // would otherwise unmount the panel that shows it.
  const [spendFailedForId, setSpendFailedForId] = useState<string>();
  if (spendError !== undefined && aiIndex?.id !== undefined && spendFailedForId !== aiIndex.id) {
    setSpendFailedForId(aiIndex.id);
  }
  const hasSpendFailed = spendFailedForId !== undefined && spendFailedForId === aiIndex?.id;

  const agentConnection = useAgentConnection({ aiIndexId: id, aiIndex, isMemoryEnabled });
  // Only the Overview of an AI index that is not managed shows the connect panel.
  const chatAgents = useChatAgents(id, { enabled: isOverviewTab && aiIndex?.managed !== true });

  // The connect panel and the setup wizard live on the Overview, so it checks for progress there.
  // Also after a failed check, so one network error doesn't stop the wait for good.
  useSetupPoll({
    isActive: isOverviewTab,
    isWaitingForAgent:
      aiIndex !== undefined &&
      (agentConnection.status === 'not_connected' || agentConnection.status === 'unknown'),
    refetchAgentConnection: agentConnection.refetch,
    // Not after a failed count: each new try would show the error toast again.
    isWaitingForDocuments:
      hasLoadedKiSummary && !kiSummaryError && aiIndex?.managed !== true && summary.total === 0,
    refetchDocumentCount: refetchKiSummary,
  });

  const {
    hideEditControls,
    showNoDocsOverview,
    showOnboardingPanel,
    showAutomationsPanel,
    showSpendPanel,
  } = useAiIndexOverviewSections({
    // A failed lookup still mounts the panel, so its error callout is not lost.
    hasRetainedSpend: hasRetainedSpend || hasSpendFailed,
    aiIndex,
    isLoading,
    hasKnowledgeIndicators,
    // A failed count does not mean the AI index is empty.
    isKnowledgeIndicatorsLoading: isKiSummaryPending || kiSummaryError !== undefined,
  });
  const pageTitle = aiIndex?.id ?? id ?? '';
  const backHref = createContextEngineUrl(CONTEXT_ENGINE_PATHS.landing);
  const sources = useMemo(() => aiIndex?.sources ?? [], [aiIndex?.sources]);
  const automations = useMemo(() => aiIndex?.automations ?? [], [aiIndex?.automations]);
  const visibleAutomationsCount = useMemo(
    () => getVisibleAutomations(automations, isMemoryEnabled).length,
    [automations, isMemoryEnabled]
  );
  const visibleWorkflowIds = useMemo(
    () => getVisibleWorkflowIds(automations, isMemoryEnabled),
    [automations, isMemoryEnabled]
  );
  const isManaged = aiIndex?.managed === true;
  const isSetupWizardEnabled = useSetupWizardEnabled();
  const setupWizardProgress = useSetupWizardProgress({
    aiIndex,
    isMemoryEnabled,
    isSetupWizardEnabled,
  });
  const setupWizard = useSetupWizard({
    aiIndexId: id,
    steps: SETUP_WIZARD_STEPS,
    progress: setupWizardProgress.progress,
    isProgressLoading: setupWizardProgress.isLoading,
    isProgressError: setupWizardProgress.isError,
    isActive: isOverviewTab,
    isEnabled: isSetupWizardEnabled,
  });
  // The setup wizard replaces the "AI index created" callout.
  const isSetupWizardShown = setupWizard.status === 'shown';
  useEffect(() => {
    if (isSetupWizardShown) {
      setShowCreatedCallout(false);
    }
  }, [isSetupWizardShown]);

  const { kibanaUrl } = useKibanaUrl();
  const onboardingPrompt = useMemo(() => {
    if (!showNoDocsOverview && !showOnboardingPanel) {
      return '';
    }
    return buildAiIndexOnboardingPrompt({
      aiIndexId: resolvedAiIndexId,
      aiIndexDest: aiIndex?.dest.value ?? '',
      kibanaUrl,
      isMemoryEnabled,
    });
  }, [
    aiIndex?.dest.value,
    isMemoryEnabled,
    kibanaUrl,
    resolvedAiIndexId,
    showNoDocsOverview,
    showOnboardingPanel,
  ]);

  useContextEngineBreadcrumbs(pageTitle ? [{ text: pageTitle }] : []);

  const headerBadges = useMemo<AppHeaderBadge[] | undefined>(() => {
    if (!aiIndex?.managed) {
      return undefined;
    }
    return [
      {
        label: managedBadgeLabel,
        color: 'hollow',
        'data-test-subj': 'contextAiIndexDetailManagedBadge',
      },
    ];
  }, [aiIndex?.managed]);

  const headerMenu = useMemo<AppHeaderMenu | undefined>(() => {
    if (!isKnowledgeIndicatorsTab || !aiIndex) {
      return undefined;
    }

    const primaryActionItem =
      discoverHref === undefined
        ? undefined
        : {
            id: 'contextListKiDiscover',
            label: discoverLinkLabel,
            iconType: 'discoverApp',
            href: discoverHref,
            testId: 'contextListKiDiscoverLink',
            ebt: { action: CONTEXT_ENGINE_UI_EBT.action.listKi.DISCOVER_LINK },
          };

    if (primaryActionItem === undefined) {
      return undefined;
    }

    return { primaryActionItem };
  }, [aiIndex, discoverHref, isKnowledgeIndicatorsTab]);

  // No count before the AI index loads: 0 would claim the AI index has no sources.
  const sourcesTabBadge = aiIndex ? sources.length : undefined;
  const headerTabs = useMemo<AppHeaderTab[] | undefined>(() => {
    if (error) {
      return undefined;
    }

    const overviewTab: AppHeaderTab = {
      id: 'overview',
      label: overviewTabLabel,
      isSelected: isOverviewTab,
      onClick: () => navigateToContextEngine(getAiIndexDetailPath(resolvedAiIndexId)),
      'data-test-subj': 'contextAiIndexDetailTab-overview',
    };

    const tabs: AppHeaderTab[] = [
      overviewTab,
      {
        id: 'sources',
        label: sourcesTabLabel,
        isSelected: isSourcesTab,
        onClick: () => navigateToContextEngine(getAiIndexSourcesPath(resolvedAiIndexId)),
        badge: sourcesTabBadge,
        'data-test-subj': 'contextAiIndexDetailTab-sources',
      },
    ];

    if (showKnowledgeIndicatorsTabInHeader) {
      tabs.push({
        id: 'knowledge_indicators',
        label: knowledgeIndicatorsTabLabel,
        isSelected: isKnowledgeIndicatorsTab,
        onClick: () => navigateToContextEngine(getAiIndexKnowledgeDocumentsPath(resolvedAiIndexId)),
        badge: hasKnowledgeIndicators ? summary.total : undefined,
        'data-test-subj': 'contextAiIndexDetailTab-knowledge_indicators',
      });
    }

    if (showReviewItemsTab) {
      tabs.push({
        id: 'review_items',
        label: reviewItemsTabLabel,
        isSelected: isReviewItemsTab,
        onClick: () => navigateToContextEngine(getAiIndexReviewItemsPath(resolvedAiIndexId)),
        badge: reviewItemsTotal > 0 ? reviewItemsTotal : undefined,
        'data-test-subj': 'contextAiIndexDetailTab-review_items',
      });
    }

    tabs.push({
      id: 'settings',
      label: settingsTabLabel,
      isSelected: isSettingsTab,
      onClick: () => navigateToContextEngine(getAiIndexSettingsPath(resolvedAiIndexId)),
      'data-test-subj': 'contextAiIndexDetailTab-settings',
    });

    return tabs;
  }, [
    error,
    hasKnowledgeIndicators,
    isKnowledgeIndicatorsTab,
    isOverviewTab,
    isReviewItemsTab,
    isSettingsTab,
    isSourcesTab,
    navigateToContextEngine,
    resolvedAiIndexId,
    reviewItemsTotal,
    showKnowledgeIndicatorsTabInHeader,
    showReviewItemsTab,
    sourcesTabBadge,
    summary.total,
  ]);

  const sourcesPanel = (
    <SourcesPanel
      isLoading={isLoading}
      aiIndex={aiIndex}
      onSaved={refetch}
      isManaged={hideEditControls}
    />
  );

  const createdCallout = showCreatedCallout && (
    <AiIndexCreatedCallout
      onDismiss={() => setShowCreatedCallout(false)}
      showMemory={isMemoryEnabled}
    />
  );

  const connectAgentPanel = (
    <ConnectAgentPanel
      prompt={onboardingPrompt}
      hasMemory={
        agentConnection.status === 'loading' ? undefined : agentConnection.status === 'connected'
      }
      chatAgents={chatAgents}
    />
  );

  // Shows the connect agent panel instead of empty widgets.
  const noDocsOverviewTabContent = (
    <>
      {createdCallout}
      {aiIndex && (
        <FailedAutomationRunsCallout aiIndexId={aiIndex.id} workflowIds={visibleWorkflowIds} />
      )}
      {connectAgentPanel}
    </>
  );

  const overviewTabContent = (
    <>
      {createdCallout}
      {/* The top sections render with skeletons right away, so nothing is pushed down while they load. */}
      <OverviewStatCards
        aiIndexId={resolvedAiIndexId}
        knowledgeDocumentsCount={kiSummaryError ? undefined : summary.total}
        sourcesCount={sources.length}
        automationsCount={visibleAutomationsCount}
        isManaged={isManaged}
        isMemoryEnabled={isMemoryEnabled}
        isLoading={isKiSummaryPending}
        isAiIndexLoading={aiIndex === undefined}
      />
      <EuiSpacer size="l" />
      {/* `key` remounts the panels for another AI index, so they never show its previous data. */}
      <EuiFlexGroup gutterSize="m" key={resolvedAiIndexId}>
        <EuiFlexItem css={shrinkableFlexItemStyle}>
          <RecentKnowledgeDocumentsPanel
            aiIndexId={resolvedAiIndexId}
            isManaged={isManaged}
            isMemoryEnabled={isMemoryEnabled}
          />
        </EuiFlexItem>
        <EuiFlexItem css={shrinkableFlexItemStyle}>
          <KnowledgeDocumentsChartPanel aiIndexId={resolvedAiIndexId} />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="l" />
      {showOnboardingPanel && (
        <>
          {connectAgentPanel}
          <EuiSpacer size="l" />
        </>
      )}
      {aiIndex && !isManaged && (
        <FailedAutomationRunsCallout aiIndexId={aiIndex.id} workflowIds={visibleWorkflowIds} />
      )}
      <AutomationsSection
        isLoading={isLoading}
        aiIndex={aiIndex}
        aiIndexId={resolvedAiIndexId}
        onSaved={refetch}
        isUnlocked={showAutomationsPanel}
        headerAction={
          hideEditControls ? undefined : <ManageAutomationsLink aiIndexId={resolvedAiIndexId} />
        }
      />
      {aiIndex && !isManaged && (
        <>
          <EuiSpacer size="l" />
          <LearnMorePanel />
        </>
      )}
    </>
  );

  const overviewRouteContent = (() => {
    if (setupWizard.status === 'loading') {
      // Wait for the wizard decision, so the normal Overview doesn't flash first. A closed wizard
      // is known from the URL id, so it skips this and shows the Overview skeleton right away.
      return (
        <EuiFlexGroup justifyContent="center" data-test-subj="contextAiIndexOverviewLoading">
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="xl" />
          </EuiFlexItem>
        </EuiFlexGroup>
      );
    }
    if (aiIndex && setupWizard.status === 'shown') {
      return (
        <SetupWizard
          key={aiIndex.id}
          aiIndex={aiIndex}
          steps={setupWizard.steps}
          currentStepId={setupWizard.currentStepId}
          doneStepIds={setupWizard.doneStepIds}
          onStepChange={setupWizard.goToStep}
          onClose={setupWizard.close}
          onSaved={refetch}
        />
      );
    }
    return showNoDocsOverview ? noDocsOverviewTabContent : overviewTabContent;
  })();

  const pageContent = error ? (
    <EuiEmptyPrompt
      iconType="error"
      color="danger"
      data-test-subj="contextAiIndexDetailError"
      title={
        <h2>
          <FormattedMessage
            id="xpack.contextEngine.aiIndexDetail.error.title"
            defaultMessage="Unable to load AI index"
          />
        </h2>
      }
      body={<p>{error.message}</p>}
    />
  ) : (
    <Routes>
      <Route path={CONTEXT_ENGINE_PATHS.detailSources} exact>
        {sourcesPanel}
      </Route>
      <Route
        path={[
          CONTEXT_ENGINE_PATHS.detailKnowledgeDocuments,
          CONTEXT_ENGINE_PATHS.detailKnowledgeDocument,
        ]}
        exact
      >
        {aiIndex ? <KnowledgeDocumentsPanel aiIndex={aiIndex} discoverHref={discoverHref} /> : null}
      </Route>
      <Route path={CONTEXT_ENGINE_PATHS.detailReviewItems} exact>
        {aiIndex &&
          !isDreamingLoading &&
          (showReviewItemsTab ? (
            <ReviewItemsPanel aiIndexId={aiIndex.id} />
          ) : (
            <Redirect to={getAiIndexDetailPath(aiIndex.id)} />
          ))}
      </Route>
      <Route path={CONTEXT_ENGINE_PATHS.detailSettings} exact>
        <SettingsTab
          isLoading={isLoading}
          aiIndex={aiIndex}
          aiIndexId={resolvedAiIndexId}
          onSaved={refetch}
          isAutomationsUnlocked={showAutomationsPanel}
          showSpendPanel={showSpendPanel}
          indexManagementHref={indexManagementHref}
        />
      </Route>
      <Route path={CONTEXT_ENGINE_PATHS.detail} exact>
        {overviewRouteContent}
      </Route>
    </Routes>
  );

  return (
    <ContextEnginePageTemplate data-test-subj="contextAiIndexDetailPage">
      <ContextEngineSubPageHeader
        backDestinationLabel={contextEngineBackDestinationLabel}
        backHref={backHref}
        onBackClick={(event) => {
          event.preventDefault();
          navigateToContextEngine(CONTEXT_ENGINE_PATHS.landing);
        }}
        pageTitle={pageTitle}
        description={aiIndex?.description || undefined}
        menu={headerMenu}
        badges={headerBadges}
        tabs={headerTabs}
      />
      <ContextEnginePageSection>{pageContent}</ContextEnginePageSection>
    </ContextEnginePageTemplate>
  );
};
