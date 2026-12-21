/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect } from 'react';
import { i18n } from '@kbn/i18n';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { css } from '@emotion/react';
import {
  EuiTitle,
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiText,
  EuiToolTip,
} from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import type { AggregateQuery } from '@kbn/es-query';
import { ESQLDataGrid, preloadESQLDataGrid } from '@kbn/esql-datagrid/public';
import type { ESQLDataGridAttrs } from './helpers';

interface ESQLDataGridAccordionProps {
  isAccordionOpen: boolean;
  dataGridAttrs?: ESQLDataGridAttrs;
  isLoading?: boolean;
  /** Set when the last query failed. Takes the place of the results. */
  hasError?: boolean;
  query: AggregateQuery;
  isTableView: boolean;
  isApproximate: boolean;
  /** Set when rendered inside a padded panel, which already provides the horizontal inset. */
  isEmbedded?: boolean;
  setIsAccordionOpen: (flag: boolean) => void;
  onAccordionToggleCb: (status: boolean) => void;
}

const LoadingSpinner = () => (
  <EuiLoadingSpinner
    size="m"
    aria-label={i18n.translate('xpack.lens.config.ESQLQueryResultsLoading', {
      defaultMessage: 'Loading ES|QL query results',
    })}
  />
);

const failedMessage = i18n.translate('xpack.lens.config.ESQLQueryResultsFailedMessage', {
  defaultMessage: "Couldn't load the query results.",
});

interface ResultsMessageProps {
  iconType?: string;
  title: string;
  hint?: string;
  'data-test-subj': string;
}

/** The single look shared by every body state that has no grid to show. */
const ResultsMessage = ({
  iconType,
  title,
  hint,
  'data-test-subj': dataTestSubj,
}: ResultsMessageProps) => (
  <EuiFlexGroup
    gutterSize="s"
    alignItems="flexStart"
    responsive={false}
    data-test-subj={dataTestSubj}
  >
    {iconType ? (
      <EuiFlexItem grow={false}>
        <EuiIcon type={iconType} color="subdued" aria-hidden="true" />
      </EuiFlexItem>
    ) : null}
    <EuiFlexItem>
      <EuiText size="s" color="subdued">
        <p>{title}</p>
        {hint ? <p>{hint}</p> : null}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const ResultsBadge = ({
  isLoading,
  hasError,
  rowCount,
}: {
  isLoading: boolean;
  hasError: boolean;
  rowCount: number | undefined;
}) => {
  const styles = useMemoCss(esqlDataGridAccordionStyles);

  return (
    <span data-test-subj="ESQLQueryResultsBadge" css={styles.badge}>
      {isLoading ? (
        <LoadingSpinner />
      ) : hasError ? (
        <EuiToolTip content={failedMessage}>
          <EuiBadge
            color="danger"
            iconType="error"
            tabIndex={0}
            aria-label={failedMessage}
            data-test-subj="ESQLQueryResultsError"
          />
        </EuiToolTip>
      ) : rowCount !== undefined ? (
        <EuiNotificationBadge size="m" color="subdued">
          {rowCount}
        </EuiNotificationBadge>
      ) : null}
    </span>
  );
};

interface ResultsBodyProps extends Pick<
  ESQLDataGridAccordionProps,
  'dataGridAttrs' | 'hasError' | 'isLoading' | 'query' | 'isTableView' | 'isApproximate'
> {
  isLoading: boolean;
}

const ResultsBody = ({
  dataGridAttrs,
  hasError,
  isLoading,
  query,
  isTableView,
  isApproximate,
}: ResultsBodyProps) => {
  const styles = useMemoCss(esqlDataGridAccordionStyles);
  const isRefreshing = isLoading && Boolean(dataGridAttrs);

  const renderContent = () => {
    if (hasError && !isLoading) {
      return <ResultsMessage title={failedMessage} data-test-subj="ESQLQueryResultsFailed" />;
    }
    if (dataGridAttrs && dataGridAttrs.rows.length === 0) {
      return (
        <ResultsMessage
          iconType="magnify"
          title={i18n.translate('xpack.lens.config.ESQLQueryResultsNoRows', {
            defaultMessage: 'No rows match this query.',
          })}
          hint={i18n.translate('xpack.lens.config.ESQLQueryResultsNoRowsHint', {
            defaultMessage: 'Check your filters and time range.',
          })}
          data-test-subj="ESQLQueryResultsNoRows"
        />
      );
    }
    if (dataGridAttrs) {
      return (
        <ESQLDataGrid
          rows={dataGridAttrs.rows}
          columns={dataGridAttrs.columns}
          dataView={dataGridAttrs.dataView}
          query={query}
          flyoutType="overlay"
          isTableView={isTableView}
          isApproximate={isApproximate}
          initialRowHeight={0}
          controlColumnIds={['openDetails']}
        />
      );
    }
    if (isLoading) {
      return (
        <div data-test-subj="ESQLQueryResultsLoading">
          <LoadingSpinner />
        </div>
      );
    }
    return (
      <ResultsMessage
        iconType="iInCircle"
        title={i18n.translate('xpack.lens.config.ESQLQueryResultsEmpty', {
          defaultMessage: 'No results to display',
        })}
        data-test-subj="ESQLQueryResultsEmpty"
      />
    );
  };

  return (
    <div
      aria-busy={isLoading}
      data-test-subj="ESQLQueryResultsBody"
      css={[styles.body, isRefreshing && styles.bodyRefreshing]}
    >
      {renderContent()}
    </div>
  );
};

export const ESQLDataGridAccordion = ({
  isAccordionOpen,
  dataGridAttrs,
  hasError = false,
  isLoading = false,
  query,
  isTableView,
  isApproximate,
  isEmbedded = false,
  setIsAccordionOpen,
  onAccordionToggleCb,
}: ESQLDataGridAccordionProps) => {
  const styles = useMemoCss(esqlDataGridAccordionStyles);

  useEffect(() => {
    preloadESQLDataGrid();
  }, []);

  const onAccordionToggle = useCallback(
    (status: boolean) => {
      setIsAccordionOpen(!isAccordionOpen);
      onAccordionToggleCb(status);
    },
    [isAccordionOpen, onAccordionToggleCb, setIsAccordionOpen]
  );

  return (
    <EuiFlexItem
      grow={isAccordionOpen ? 1 : false}
      data-test-subj="ESQLQueryResults"
      css={[
        styles.container,
        isEmbedded ? styles.containerEmbedded : styles.containerPadded,
        isAccordionOpen ? styles.childWrapperOpen : styles.childWrapperClosed,
      ]}
    >
      <EuiAccordion
        id="esql-results"
        css={styles.accordion}
        buttonContent={
          <EuiTitle size="xxs" css={styles.title}>
            <h5>
              {i18n.translate('xpack.lens.config.ESQLQueryResultsTitle', {
                defaultMessage: 'ES|QL Query Results',
              })}
            </h5>
          </EuiTitle>
        }
        buttonProps={{
          paddingSize: isEmbedded ? 's' : 'm',
        }}
        initialIsOpen={isAccordionOpen}
        forceState={isAccordionOpen ? 'open' : 'closed'}
        onToggle={onAccordionToggle}
        extraAction={
          <ResultsBadge
            isLoading={isLoading}
            hasError={hasError}
            rowCount={dataGridAttrs?.rows.length}
          />
        }
      >
        {isAccordionOpen && (
          <ResultsBody
            dataGridAttrs={dataGridAttrs}
            hasError={hasError}
            isLoading={isLoading}
            query={query}
            isTableView={isTableView}
            isApproximate={isApproximate}
          />
        )}
      </EuiAccordion>
    </EuiFlexItem>
  );
};

const esqlDataGridAccordionStyles = {
  container: ({ euiTheme }: UseEuiTheme) =>
    css({
      borderBottom: euiTheme.border.thin,
    }),
  containerPadded: ({ euiTheme }: UseEuiTheme) =>
    css({
      padding: `0 ${euiTheme.size.base}`,
    }),
  containerEmbedded: () =>
    css({
      padding: 0,
    }),
  childWrapperOpen: () =>
    css({
      '.euiAccordion__childWrapper': {
        flex: 1,
      },
    }),
  childWrapperClosed: () =>
    css({
      '.euiAccordion__childWrapper': {
        flex: 'none',
      },
    }),
  accordion: () =>
    css`
      .euiAccordion__children {
        display: flex;
        flex-direction: column;
        height: 100%;
      }
      .euiDataGrid__virtualized {
        /* Prevents the horizontal scrollbar from toggling on/off as the accordion's
         * height-animating ancestor resizes, which otherwise feeds back into EUI's
         * column-width/ResizeObserver calculation and can hang the tab. */
        overflow-x: scroll !important;
      }
    `,
  title: () =>
    css({
      padding: '2px',
    }),
  badge: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'inline-flex',
      justifyContent: 'center',
      minInlineSize: euiTheme.size.l,
    }),
  body: ({ euiTheme }: UseEuiTheme) =>
    css({
      paddingBlock: `${euiTheme.size.s} ${euiTheme.size.m}`,
      transition: `opacity ${euiTheme.animation.fast}`,
    }),
  bodyRefreshing: () =>
    css({
      opacity: 0.5,
    }),
};
