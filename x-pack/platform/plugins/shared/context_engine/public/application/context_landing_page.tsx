/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, EuiSwitch } from '@elastic/eui';
import type { AppHeaderMenu } from '@kbn/app-header';
import {
  ContentList,
  ContentListFooter,
  ContentListToolbar,
  useContentListPagination,
} from '@kbn/content-list';
import { ContentListClientProvider } from '@kbn/content-list-provider-client';
import { i18n } from '@kbn/i18n';
import React, { useCallback, useMemo, useState } from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../common/telemetry';
import {
  AiIndexCardGrid,
  AiIndexListError,
  AiIndexManagedRowList,
  AiIndexOnboardingPanel,
  CreateAiIndexModal,
} from './components/ai_index_list';
import { useAiIndexListMode } from './hooks/use_ai_index_list_mode';
import { useContextEngineBreadcrumbs } from './hooks/use_context_engine_breadcrumbs';
import { useListAiIndices } from './hooks/use_list_ai_indices';
import { useKibana } from './hooks/use_kibana';
import { ContextEngineLandingHeader } from './layout/context_engine_page_header';
import {
  ContextEnginePageSection,
  ContextEnginePageTemplate,
} from './layout/context_engine_page_template';
import { AI_INDICES_PER_PAGE, AI_INDEX_LIST_LABELS } from './utils/ai_index_content_list_utils';

const showManagedLabel = i18n.translate('xpack.contextEngine.landing.showManagedSwitchLabel', {
  defaultMessage: 'Show managed indices',
});

const landingTitle = i18n.translate('xpack.contextEngine.landing.title', {
  defaultMessage: 'Context',
});

const landingDescriptionText = i18n.translate('xpack.contextEngine.landing.descriptionText', {
  defaultMessage:
    'Turn raw source data into distilled context agents can use to solve problems faster.',
});

const createAiIndexButtonLabel = i18n.translate('xpack.contextEngine.createAiIndexButton', {
  defaultMessage: 'Create AI Index',
});

const ContextLandingPageContent = ({
  isLoading,
  onOpenCreateModal,
  showManagedAiIndices,
  onShowManagedAiIndicesChange,
}: {
  isLoading: boolean;
  onOpenCreateModal: () => void;
  showManagedAiIndices: boolean;
  onShowManagedAiIndicesChange: (showManagedAiIndices: boolean) => void;
}) => {
  const { services } = useKibana();
  const contextEngineLinks = services.docLinks.links.contextEngine;
  const { mode, error } = useAiIndexListMode(isLoading);
  const { setPageIndex } = useContentListPagination();

  useContextEngineBreadcrumbs();

  // Narrowing the list can drop the page the user is on, which would leave the grid blank.
  const onShowManagedChange = useCallback(
    (showManaged: boolean) => {
      setPageIndex(0);
      onShowManagedAiIndicesChange(showManaged);
    },
    [onShowManagedAiIndicesChange, setPageIndex]
  );

  const showCreateInHeader = mode !== 'empty';

  const headerMenu = useMemo<AppHeaderMenu | undefined>(() => {
    if (!showCreateInHeader) {
      return undefined;
    }

    return {
      primaryActionItem: {
        id: 'createAiIndex',
        label: createAiIndexButtonLabel,
        iconType: 'plusCircle',
        run: onOpenCreateModal,
        testId: 'contextCreateAiIndexButton',
        ebt: {
          action: CONTEXT_ENGINE_UI_EBT.action.aiIndexList.CREATE,
          detail: CONTEXT_ENGINE_UI_EBT.element.aiIndexListPage,
        },
      },
    };
  }, [onOpenCreateModal, showCreateInHeader]);

  const headerDescription = useMemo(
    () => ({
      text: landingDescriptionText,
      learnMoreUrl: contextEngineLinks.overview,
    }),
    [contextEngineLinks.overview]
  );

  return (
    <ContextEnginePageTemplate data-test-subj="contextLandingPage">
      <ContextEngineLandingHeader
        pageTitle={landingTitle}
        description={headerDescription}
        menu={headerMenu}
        docLink={contextEngineLinks.overview}
      />
      <ContextEnginePageSection>
        {error ? (
          <AiIndexListError error={error} />
        ) : (
          <>
            <ContentList emptyState={<AiIndexOnboardingPanel onCreateClick={onOpenCreateModal} />}>
              <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
                <EuiFlexItem>
                  <ContentListToolbar data-test-subj="contextAiIndexList" />
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiSwitch
                    label={showManagedLabel}
                    checked={showManagedAiIndices}
                    onChange={(event) => onShowManagedChange(event.target.checked)}
                    data-test-subj="contextAiIndexListShowManagedSwitch"
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
              <AiIndexCardGrid />
              <ContentListFooter data-test-subj="contextAiIndexListFooter" />
            </ContentList>
            {mode === 'empty' && <AiIndexManagedRowList />}
          </>
        )}
      </ContextEnginePageSection>
    </ContextEnginePageTemplate>
  );
};

export const ContextLandingPage = () => {
  const { services } = useKibana();
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [showManagedAiIndices, setShowManagedAiIndices] = useState(false);
  const { findItems, isLoading } = useListAiIndices({
    includeManaged: showManagedAiIndices,
  });

  return (
    <>
      <ContentListClientProvider
        id="context-engine-ai-indices"
        queryKeyScope={`context-engine-ai-indices-${showManagedAiIndices ? 'all' : 'user'}-listing`}
        core={services}
        labels={AI_INDEX_LIST_LABELS}
        findItems={findItems}
        features={{
          sorting: false,
          selection: false,
          pagination: {
            initialPageSize: AI_INDICES_PER_PAGE,
            pageSizeOptions: [AI_INDICES_PER_PAGE],
          },
        }}
      >
        <ContextLandingPageContent
          isLoading={isLoading}
          onOpenCreateModal={() => setIsCreateModalOpen(true)}
          showManagedAiIndices={showManagedAiIndices}
          onShowManagedAiIndicesChange={setShowManagedAiIndices}
        />
      </ContentListClientProvider>
      {isCreateModalOpen && <CreateAiIndexModal onClose={() => setIsCreateModalOpen(false)} />}
    </>
  );
};
