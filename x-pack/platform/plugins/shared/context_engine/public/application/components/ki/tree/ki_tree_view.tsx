/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiEmptyPrompt,
  EuiLink,
  EuiPanel,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTextColor,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import React from 'react';
import { MAX_KI_TYPE_COUNTS } from '../../../../../common/constants';
import type { GetAiIndexResponse } from '../../../../../common/http_api/ai_indices';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../common/telemetry';
import { usePrefetchKi } from '../../../hooks/use_prefetch_ki';
import type { KiViewMode } from '../ki_view_mode_toggle';
import { ListKiFiltersRow } from '../list/list_ki_filters_row';
import { ListKiHeader } from '../list/list_ki_header';
import { useListKiPanelStyles } from '../list/list_ki_panel_styles';
import { KiViewer } from '../view/ki_viewer';
import { KiTree } from './ki_tree';
import { useKiTree } from './use_ki_tree';

interface KiTreeViewProps {
  aiIndex: GetAiIndexResponse;
  discoverHref?: string;
  viewMode: KiViewMode;
  onViewModeChange: (viewMode: KiViewMode) => void;
}

const treeNavLabel = i18n.translate('xpack.contextEngine.knowledgeDocuments.tree.navLabel', {
  defaultMessage: 'Knowledge document types',
});

const KiTreeNoResults = ({ onClearFilters }: { onClearFilters: () => void }) => (
  <EuiText size="s" data-test-subj="contextListKiNoResults">
    <p>
      {/* Only the sentence is subdued, so the link keeps the link color. */}
      <EuiTextColor color="subdued">
        <FormattedMessage
          id="xpack.contextEngine.aiIndexDetail.listKi.noResults"
          defaultMessage="Nothing matches these filters."
        />
      </EuiTextColor>{' '}
      <EuiLink
        color="primary"
        onClick={onClearFilters}
        data-test-subj="contextListKiClearFilters"
        {...getEbtProps({
          element: CONTEXT_ENGINE_UI_EBT.element.aiIndexDetailPageListKiPanel,
          action: CONTEXT_ENGINE_UI_EBT.action.aiIndexList.CLEAR_FILTERS,
        })}
      >
        <FormattedMessage
          id="xpack.contextEngine.aiIndexDetail.listKi.clearFilters"
          defaultMessage="Clear filters"
        />
      </EuiLink>
    </p>
  </EuiText>
);

const KiTreeEmpty = () => (
  <EuiEmptyPrompt
    iconType="document"
    titleSize="xs"
    data-test-subj="contextListKiEmpty"
    title={
      <h3>
        {i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.emptyTitle', {
          defaultMessage: 'No Knowledge documents found',
        })}
      </h3>
    }
  />
);

const KiViewerPlaceholder = () => (
  <EuiPanel hasBorder paddingSize="l" data-test-subj="contextKiViewerPlaceholder">
    <EuiEmptyPrompt
      iconType="document"
      titleSize="xs"
      color="subdued"
      title={
        <h3>
          <FormattedMessage
            id="xpack.contextEngine.knowledgeDocuments.viewerPlaceholder.title"
            defaultMessage="Select a Knowledge document"
          />
        </h3>
      }
      body={
        <p>
          <FormattedMessage
            id="xpack.contextEngine.knowledgeDocuments.viewerPlaceholder.body"
            defaultMessage="Open a type in the tree and pick a document to read it here."
          />
        </p>
      }
    />
  </EuiPanel>
);

/** List-mode Knowledge documents UI: header, filters, the type tree and the open document. */
export const KiTreeView = ({
  aiIndex,
  discoverHref,
  viewMode,
  onViewModeChange,
}: KiTreeViewProps) => {
  const styles = useListKiPanelStyles();
  const {
    aiIndexId,
    total,
    tree,
    toggleGroup,
    toggleType,
    showMore,
    statusFilter,
    onStatusFilterChange,
    sort,
    onSortChange,
    searchText,
    onSearchTextChange,
    onSearchSubmit,
    hasActiveFilters,
    clearFilters,
    selectedKi,
    selectKi,
    isTruncated,
    isLoading,
    isFetching,
    error,
  } = useKiTree(aiIndex);
  const prefetchKi = usePrefetchKi(aiIndexId);
  const isRefetching = isFetching && !isLoading;

  const renderTree = () => {
    if (tree.length === 0) {
      return hasActiveFilters ? <KiTreeNoResults onClearFilters={clearFilters} /> : <KiTreeEmpty />;
    }
    return (
      <nav aria-label={treeNavLabel} css={styles.list} data-test-subj="contextListKiList">
        <KiTree
          tree={tree}
          selectedKi={selectedKi}
          onSelectKi={selectKi}
          onHoverKi={prefetchKi}
          onToggleGroup={toggleGroup}
          onToggleType={toggleType}
          onShowMore={showMore}
          isRefetching={isRefetching}
          discoverHref={discoverHref}
        />
        {isTruncated ? (
          <EuiText size="xs" color="subdued" css={styles.listNote}>
            <p data-test-subj="contextKiTreeTypesTruncated">
              <FormattedMessage
                id="xpack.contextEngine.knowledgeDocuments.tree.typesTruncated"
                defaultMessage="Showing the {count, number} largest types."
                values={{ count: MAX_KI_TYPE_COUNTS }}
              />
            </p>
          </EuiText>
        ) : null}
      </nav>
    );
  };

  const renderBody = () => {
    if (isLoading) {
      return (
        <>
          <EuiSpacer size="m" />
          <EuiSkeletonText lines={4} data-test-subj="contextListKiLoading" />
        </>
      );
    }
    if (error) {
      return (
        <>
          <EuiSpacer size="m" />
          <EuiText size="s" color="danger" data-test-subj="contextListKiError">
            <p>
              {i18n.translate('xpack.contextEngine.aiIndexDetail.listKi.error', {
                defaultMessage: 'Unable to load Knowledge documents.',
              })}
            </p>
          </EuiText>
        </>
      );
    }
    // The viewer keeps its place even when the tree is empty, so a filter that matches nothing
    // does not unmount an unsaved edit (or hide a shared link's document).
    if (tree.length === 0 && !selectedKi) {
      return (
        <>
          {hasActiveFilters ? <EuiSpacer size="m" /> : null}
          {renderTree()}
        </>
      );
    }
    return (
      <div css={styles.split} data-test-subj="contextListKiSplit">
        <div>{renderTree()}</div>
        <div
          css={[styles.viewerColumn, !selectedKi && styles.viewerColumnPlaceholder]}
          data-test-subj="contextListKiViewerColumn"
        >
          {selectedKi ? (
            <KiViewer
              key={`${selectedKi.index}:${selectedKi.kiId}`}
              aiIndexId={aiIndexId}
              selectedKi={selectedKi}
            />
          ) : (
            <KiViewerPlaceholder />
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <ListKiHeader
        total={total}
        isLoading={isLoading}
        hasError={Boolean(error)}
        discoverHref={discoverHref}
        viewMode={viewMode}
        onViewModeChange={onViewModeChange}
      />
      <ListKiFiltersRow
        searchText={searchText}
        isSearchLoading={isRefetching}
        onSearchTextChange={onSearchTextChange}
        onSearchSubmit={onSearchSubmit}
        statusFilter={statusFilter}
        onStatusFilterChange={onStatusFilterChange}
        sort={sort}
        onSortChange={onSortChange}
      />
      {renderBody()}
    </>
  );
};
