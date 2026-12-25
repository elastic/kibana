/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import {
  EuiFlexGroup,
  EuiFlexItem,
  useEuiTheme,
  EuiButtonIcon,
  EuiToolTip,
  EuiTab,
  EuiTabs,
  EuiNotificationBadge,
  EuiFieldSearch,
  EuiText,
} from '@elastic/eui';
import { FAVORITES_LIMIT as ESQL_STARRED_QUERIES_LIMIT } from '@kbn/content-management-favorites-common';
import type { Interpolation, Theme } from '@emotion/react';
import { css } from '@emotion/react';
import type { QuerySource } from '@kbn/esql-types/src/esql_telemetry_types';
import { type QueryHistoryItem, getHistoryItems, getStorageStats } from '../history_local_storage';
import { HistoryTabId } from '../types';
import type { EsqlStarredQueriesService, StarredQueryItem } from './esql_starred_queries_service';
import { useRestorableState } from '../restorable_state';
import { QueryList } from './query_list';

export function HistoryAndStarredQueriesTabs({
  containerCSS,
  containerWidth,
  onUpdateAndSubmit,
  onClose,
  height,
  starredQueriesService = null,
  enableCreateView = false,
}: {
  containerCSS: Interpolation<Theme>;
  containerWidth: number;
  onUpdateAndSubmit: (qs: string, querySource: QuerySource) => void;
  onClose: () => void;
  height: number;
  starredQueriesService: EsqlStarredQueriesService | null;
  enableCreateView?: boolean;
}) {
  const [starredQueries, setStarredQueries] = useState<StarredQueryItem[]>([]);
  const [historyItems, setHistoryItems] = useState<QueryHistoryItem[]>(() =>
    getHistoryItems('desc')
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [starredSearchQuery, setStarredSearchQuery] = useState('');

  useEffect(() => {
    const updateHistoryItems = () => {
      setHistoryItems(getHistoryItems('desc'));
    };

    updateHistoryItems();

    // Update on mount and when onUpdateAndSubmit changes (indicating potential new queries)
  }, [onUpdateAndSubmit]);

  useEffect(() => {
    if (!starredQueriesService) {
      return;
    }
    const subscription = starredQueriesService.queries$.subscribe((nextQueries) => {
      setStarredQueries(nextQueries);
    });
    return () => subscription.unsubscribe();
  }, [starredQueriesService]);

  // Filter history items based on search query
  const filteredHistoryItems = useMemo(() => {
    if (!searchQuery.trim()) {
      return historyItems;
    }
    return historyItems.filter((item) =>
      item.queryString.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [searchQuery, historyItems]);

  // Filter starred queries based on search query
  const filteredStarredQueries = useMemo(() => {
    if (!starredSearchQuery.trim()) {
      return starredQueries;
    }
    return starredQueries.filter((item) =>
      item.queryString.toLowerCase().includes(starredSearchQuery.toLowerCase())
    );
  }, [starredSearchQuery, starredQueries]);

  // Create stable QueryList components outside of tabs array
  const historyQueryList = useMemo(
    () => (
      <QueryList
        containerCSS={containerCSS}
        onUpdateAndSubmit={onUpdateAndSubmit}
        containerWidth={containerWidth}
        height={height}
        listItems={filteredHistoryItems}
        dataTestSubj="ESQLEditor-queryHistory"
        tableCaption={i18n.translate('esqlEditor.query.querieshistoryTable', {
          defaultMessage: 'Queries history table',
        })}
        starredQueriesService={starredQueriesService ?? undefined}
        enableCreateView={enableCreateView}
      />
    ),
    [
      containerCSS,
      onUpdateAndSubmit,
      containerWidth,
      height,
      filteredHistoryItems,
      starredQueriesService,
      enableCreateView,
    ]
  );

  const starredQueryList = useMemo(
    () => (
      <QueryList
        containerCSS={containerCSS}
        onUpdateAndSubmit={onUpdateAndSubmit}
        containerWidth={containerWidth}
        height={height}
        listItems={filteredStarredQueries}
        dataTestSubj="ESQLEditor-starredQueries"
        tableCaption={i18n.translate('esqlEditor.query.starredQueriesTable', {
          defaultMessage: 'Starred queries table',
        })}
        starredQueriesService={starredQueriesService ?? undefined}
        isStarredTab={true}
        enableCreateView={enableCreateView}
      />
    ),
    [
      containerCSS,
      onUpdateAndSubmit,
      containerWidth,
      height,
      filteredStarredQueries,
      starredQueriesService,
      enableCreateView,
    ]
  );

  const { euiTheme } = useEuiTheme();
  const tabs = useMemo(() => {
    // use typed helper instead of .filter directly to remove falsy values from result type
    function filterMissing<T>(array: Array<T | false>): T[] {
      return array.filter((item): item is T => item !== false);
    }
    return filterMissing([
      {
        id: HistoryTabId.recentQueries,
        name: i18n.translate('esqlEditor.query.historyQueriesTabLabel', {
          defaultMessage: 'Recent',
        }),
        dataTestSubj: 'history-queries-tab',
        append: (
          <EuiNotificationBadge className="eui-alignCenter" size="m" color="subdued">
            {historyItems?.length}
          </EuiNotificationBadge>
        ),
        content: historyQueryList,
      },
      starredQueriesService !== null && {
        id: HistoryTabId.standardQueries,
        dataTestSubj: 'starred-queries-tab',
        name: i18n.translate('esqlEditor.query.starredQueriesTabLabel', {
          defaultMessage: 'Starred',
        }),
        append: (
          <EuiNotificationBadge className="eui-alignCenter" size="m" color="subdued">
            {starredQueries?.length}
          </EuiNotificationBadge>
        ),
        content: starredQueryList,
      },
    ]);
  }, [
    historyItems?.length,
    historyQueryList,
    starredQueries?.length,
    starredQueriesService,
    starredQueryList,
  ]);

  const [selectedTabId, setSelectedTabId] = useRestorableState(
    'historySelectedTabId',
    HistoryTabId.recentQueries
  );

  const selectedTabContent = useMemo(() => {
    return tabs.find((obj) => obj.id === selectedTabId)?.content;
  }, [selectedTabId, tabs]);

  const renderTabs = useCallback(() => {
    return tabs.map((tab, index) => (
      <EuiTab
        key={index}
        onClick={() => setSelectedTabId(tab.id)}
        isSelected={tab.id === selectedTabId}
        append={tab.append}
        data-test-subj={tab.dataTestSubj}
      >
        {tab.name}
      </EuiTab>
    ));
  }, [selectedTabId, tabs, setSelectedTabId]);

  const isRecentTab = selectedTabId === HistoryTabId.recentQueries;
  const queryCountLabel = isRecentTab
    ? i18n.translate('esqlEditor.history.historyItemsStorage', {
        defaultMessage: 'Showing {queryCount} queries',
        values: {
          queryCount: searchQuery.trim()
            ? filteredHistoryItems.length
            : getStorageStats().queryCount,
        },
      })
    : i18n.translate('esqlEditor.history.starredItemslimit', {
        defaultMessage: 'Showing {starredItemsCount} queries (max {starredItemsLimit})',
        values: {
          starredItemsCount: filteredStarredQueries.length,
          starredItemsLimit: ESQL_STARRED_QUERIES_LIMIT,
        },
      });
  const setActiveSearchQuery = isRecentTab ? setSearchQuery : setStarredSearchQuery;
  const searchPlaceholder = isRecentTab
    ? i18n.translate('esqlEditor.history.searchPlaceholder', {
        defaultMessage: 'Search query history',
      })
    : i18n.translate('esqlEditor.starred.searchPlaceholder', {
        defaultMessage: 'Search starred queries',
      });

  return (
    <>
      <EuiFlexGroup
        data-test-subj="ESQLEditor-history-container"
        responsive={false}
        wrap
        gutterSize="s"
        alignItems="center"
        justifyContent="spaceBetween"
        css={css`
          padding: ${euiTheme.size.s};
          border-block-start: ${euiTheme.border.thin};
        `}
      >
        <EuiTabs bottomBorder={false} size="s">
          {renderTabs()}
        </EuiTabs>
        <EuiFlexGroup
          responsive={false}
          wrap
          alignItems="center"
          gutterSize="s"
          css={{ flexGrow: 0, minInlineSize: 0, maxInlineSize: '100%' }}
        >
          <EuiText
            size="xs"
            color="subdued"
            data-test-subj="ESQLEditor-history-starred-queries-helpText"
          >
            <p>{queryCountLabel}</p>
          </EuiText>
          <EuiFlexGroup
            responsive={false}
            alignItems="center"
            gutterSize="s"
            css={{ minInlineSize: 0, maxInlineSize: '100%' }}
          >
            <EuiFlexItem grow={false} css={{ flexShrink: 1, inlineSize: 400, minInlineSize: 0 }}>
              <EuiFieldSearch
                key={selectedTabId}
                placeholder={searchPlaceholder}
                compressed
                fullWidth
                value={isRecentTab ? searchQuery : starredSearchQuery}
                onChange={(e) => setActiveSearchQuery(e.target.value)}
                data-test-subj={
                  isRecentTab ? 'ESQLEditor-history-search' : 'ESQLEditor-starred-search'
                }
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiToolTip
                position="top"
                content={i18n.translate('esqlEditor.history.closeLabel', {
                  defaultMessage: 'Close',
                })}
                disableScreenReaderOutput
              >
                <EuiButtonIcon
                  iconType="cross"
                  size="xs"
                  color="text"
                  onClick={onClose}
                  aria-label={i18n.translate('esqlEditor.history.closeLabel', {
                    defaultMessage: 'Close',
                  })}
                  data-test-subj="ESQLEditor-history-close-button"
                />
              </EuiToolTip>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiFlexGroup>
      </EuiFlexGroup>
      {selectedTabContent}
    </>
  );
}
