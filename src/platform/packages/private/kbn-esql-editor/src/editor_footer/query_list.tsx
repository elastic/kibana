/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { useState, useEffect, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { CustomItemAction } from '@elastic/eui';
import {
  EuiFlexGroup,
  EuiFlexItem,
  useEuiTheme,
  EuiInMemoryTable,
  EuiButtonIcon,
  EuiCopy,
  EuiToolTip,
  euiScrollBarStyles,
} from '@elastic/eui';
import type { Interpolation, Theme } from '@emotion/react';
import { css } from '@emotion/react';
import { QuerySource } from '@kbn/esql-types/src/esql_telemetry_types';
import { type QueryHistoryItem, getTrimmedQuery } from '../history_local_storage';
import { getReducedSpaceStyling } from './history_starred_queries_helpers';
import type { EsqlStarredQueriesService, StarredQueryItem } from './esql_starred_queries_service';
import { DiscardStarredQueryModal } from './discard_starred_query';
import { CreateViewModal } from '../save_as_view/create_view_modal';
import { createViewLabel } from '../save_as_view/create_view_i18n';
import { ViewCreatedSource } from '../telemetry/telemetry_service';
import { useCanCreateView } from '../save_as_view/use_can_create_view';
import { useApplySavedView } from '../save_as_view/use_apply_saved_view';
import { getTableColumns } from './query_list_columns';

export function QueryList({
  containerCSS,
  containerWidth,
  onUpdateAndSubmit,
  height,
  listItems,
  starredQueriesService,
  tableCaption,
  dataTestSubj,
  isStarredTab = false,
  enableCreateView = false,
}: {
  listItems: QueryHistoryItem[];
  containerCSS: Interpolation<Theme>;
  containerWidth: number;
  onUpdateAndSubmit: (qs: string, querySource: QuerySource) => void;
  height: number;
  starredQueriesService?: EsqlStarredQueriesService;
  tableCaption?: string;
  dataTestSubj?: string;
  isStarredTab?: boolean;
  enableCreateView?: boolean;
}) {
  const theme = useEuiTheme();
  const scrollBarStyles = euiScrollBarStyles(theme);
  const [isDiscardQueryModalVisible, setIsDiscardQueryModalVisible] = useState(false);
  const [queryToSave, setQueryToSave] = useState<string>();
  const applySavedView = useApplySavedView();
  const canCreateView = useCanCreateView(enableCreateView);
  const [starredQueries, setStarredQueries] = useState<StarredQueryItem[]>([]);
  const starredQueriesCount = starredQueries.length;

  // Subscribe to starred queries changes to force re-render
  useEffect(() => {
    if (!starredQueriesService) return;

    const subscription = starredQueriesService.queries$.subscribe((nextQueries) => {
      setStarredQueries(nextQueries);
    });

    return () => subscription.unsubscribe();
  }, [starredQueriesService]);

  useEffect(() => {
    if (!starredQueriesService) return;

    const subscription = starredQueriesService.discardModalVisibility$.subscribe(
      setIsDiscardQueryModalVisible
    );

    return () => subscription.unsubscribe();
  }, [starredQueriesService]);

  // Add simple sorting state that won't interfere with pagination
  const sorting = useMemo(
    () => ({
      sort: {
        field: 'timeRan' as keyof QueryHistoryItem,
        direction: 'desc' as const,
      },
    }),
    []
  );

  // Only show pagination if more than 20 items
  const pagination = useMemo(() => {
    if (listItems.length > 20) {
      return {
        initialPageSize: 20,
        showPerPageOptions: false,
      };
    }
    return undefined;
  }, [listItems.length]);

  const actions: Array<CustomItemAction<QueryHistoryItem>> = useMemo(() => {
    return [
      {
        render: (item: QueryHistoryItem) => {
          const StarredQueryButton = starredQueriesService?.renderStarredButton(item);
          const isStarred =
            starredQueriesService?.checkIfQueryIsStarred(getTrimmedQuery(item.queryString)) ??
            false;
          return (
            <EuiFlexGroup
              gutterSize="xs"
              responsive={false}
              data-has-starred={starredQueriesCount > 0}
            >
              {StarredQueryButton && <EuiFlexItem grow={false}>{StarredQueryButton}</EuiFlexItem>}
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  position="top"
                  content={i18n.translate('esqlEditor.query.esqlQueriesListRun', {
                    defaultMessage: 'Run query',
                  })}
                  disableScreenReaderOutput
                >
                  <EuiButtonIcon
                    iconType="play"
                    aria-label={i18n.translate('esqlEditor.query.esqlQueriesListRun', {
                      defaultMessage: 'Run query',
                    })}
                    data-test-subj="ESQLEditor-history-starred-queries-run-button"
                    role="button"
                    iconSize="m"
                    onClick={() =>
                      onUpdateAndSubmit(
                        item.queryString,
                        isStarred ? QuerySource.STARRED : QuerySource.HISTORY
                      )
                    }
                    css={css`
                      cursor: pointer;
                    `}
                  />
                </EuiToolTip>
              </EuiFlexItem>
              {canCreateView && (
                <EuiFlexItem grow={false}>
                  <EuiToolTip position="top" content={createViewLabel} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="tablePlus"
                      aria-label={createViewLabel}
                      data-test-subj="ESQLEditor-history-create-view-button"
                      role="button"
                      iconSize="m"
                      onClick={() => setQueryToSave(item.queryString)}
                      css={css`
                        cursor: pointer;
                      `}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              )}
              <EuiFlexItem grow={false}>
                <EuiCopy
                  textToCopy={item.queryString}
                  beforeMessage={i18n.translate('esqlEditor.query.esqlQueriesCopy', {
                    defaultMessage: 'Copy query to clipboard',
                  })}
                  tooltipProps={{ disableScreenReaderOutput: true }}
                >
                  {(copy) => (
                    <EuiButtonIcon
                      iconType="copy"
                      iconSize="m"
                      onClick={copy}
                      css={css`
                        cursor: pointer;
                      `}
                      aria-label={i18n.translate('esqlEditor.query.esqlQueriesCopy', {
                        defaultMessage: 'Copy query to clipboard',
                      })}
                    />
                  )}
                </EuiCopy>
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
    ];
  }, [
    canCreateView,
    onUpdateAndSubmit,
    setQueryToSave,
    starredQueriesCount,
    starredQueriesService,
  ]);

  const isOnReducedSpaceLayout = containerWidth < 560;
  const columns = useMemo(() => {
    return getTableColumns(containerWidth, isOnReducedSpaceLayout, actions, isStarredTab);
  }, [containerWidth, isOnReducedSpaceLayout, actions, isStarredTab]);

  const { euiTheme } = theme;
  const extraStyling = isOnReducedSpaceLayout ? getReducedSpaceStyling() : '';

  const tableStyling = css`
    .euiTableRowCell {
      vertical-align: top;
      border: none;
    }
    border-bottom-left-radius: ${euiTheme.border.radius.medium};
    border-top-left-radius: ${euiTheme.border.radius.medium};
    max-height: ${height}px;
    overflow-y: auto;
    ${scrollBarStyles}
    ${extraStyling}
  `;

  return (
    <div data-test-subj={dataTestSubj ?? 'ESQLEditor-queryList'} css={containerCSS}>
      <EuiInMemoryTable
        tableCaption={
          tableCaption ||
          i18n.translate('esqlEditor.query.queriesListTable', {
            defaultMessage: 'ES|QL Queries table',
          })
        }
        responsiveBreakpoint={false}
        items={listItems}
        columns={columns}
        sorting={sorting}
        pagination={pagination}
        css={tableStyling}
        tableLayout={containerWidth < 560 ? 'auto' : 'fixed'}
      />
      {isDiscardQueryModalVisible && (
        <DiscardStarredQueryModal
          onClose={async (dismissFlag, removeQuery) =>
            (await starredQueriesService?.onDiscardModalClose(dismissFlag, removeQuery)) ??
            Promise.resolve()
          }
        />
      )}
      {queryToSave !== undefined && (
        <CreateViewModal
          query={queryToSave}
          onClose={() => setQueryToSave(undefined)}
          onSaved={applySavedView}
          source={ViewCreatedSource.QUERY_HISTORY}
        />
      )}
    </div>
  );
}
