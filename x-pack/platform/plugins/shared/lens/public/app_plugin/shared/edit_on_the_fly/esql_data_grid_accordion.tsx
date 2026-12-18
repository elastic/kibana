/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback } from 'react';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import {
  EuiTitle,
  EuiAccordion,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import type { AggregateQuery } from '@kbn/es-query';
import { ESQLDataGrid } from '@kbn/esql-datagrid/public';
import type { ESQLDataGridAttrs } from './helpers';

interface ESQLDataGridAccordionProps {
  isAccordionOpen: boolean;
  dataGridAttrs?: ESQLDataGridAttrs;
  isLoading?: boolean;
  query: AggregateQuery;
  isTableView: boolean;
  isApproximate: boolean;
  /** Set when rendered inside a padded panel, which already provides the horizontal inset. */
  isEmbedded?: boolean;
  setIsAccordionOpen: (flag: boolean) => void;
  onAccordionToggleCb: (status: boolean) => void;
}

export const ESQLDataGridAccordion = ({
  isAccordionOpen,
  dataGridAttrs,
  isLoading = false,
  query,
  isTableView,
  isApproximate,
  isEmbedded = false,
  setIsAccordionOpen,
  onAccordionToggleCb,
}: ESQLDataGridAccordionProps) => {
  const onAccordionToggle = useCallback(
    (status: boolean) => {
      setIsAccordionOpen(!isAccordionOpen);
      onAccordionToggleCb(status);
    },
    [isAccordionOpen, onAccordionToggleCb, setIsAccordionOpen]
  );
  const { euiTheme } = useEuiTheme();
  const loadingSpinner = (
    <EuiLoadingSpinner
      size="m"
      aria-label={i18n.translate('xpack.lens.config.ESQLQueryResultsLoading', {
        defaultMessage: 'Loading ES|QL query results',
      })}
    />
  );
  return (
    <EuiFlexItem
      grow={isAccordionOpen ? 1 : false}
      data-test-subj="ESQLQueryResults"
      css={css`
        .euiAccordion__childWrapper {
          flex: ${isAccordionOpen ? 1 : 'none'};
        }
        padding: ${isEmbedded ? 0 : `0 ${euiTheme.size.base}`};
        border-bottom: ${euiTheme.border.thin};
      `}
    >
      <EuiAccordion
        id="esql-results"
        css={css`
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
        `}
        buttonContent={
          <EuiTitle
            size="xxs"
            css={css`
                padding: 2px;
              }
            `}
          >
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
          <span
            data-test-subj="ESQLQueryResultsBadge"
            css={css`
              display: inline-flex;
              justify-content: center;
              min-inline-size: ${euiTheme.size.l};
            `}
          >
            {isLoading ? (
              loadingSpinner
            ) : dataGridAttrs ? (
              <EuiNotificationBadge size="m" color="subdued">
                {dataGridAttrs.rows.length}
              </EuiNotificationBadge>
            ) : null}
          </span>
        }
      >
        {isAccordionOpen && (
          <div
            aria-busy={isLoading}
            data-test-subj="ESQLQueryResultsBody"
            css={css`
              padding-block: ${euiTheme.size.s} ${euiTheme.size.m};
              opacity: ${isLoading && dataGridAttrs ? 0.5 : 1};
              transition: opacity ${euiTheme.animation.fast};
            `}
          >
            {dataGridAttrs ? (
              <>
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
              </>
            ) : isLoading ? (
              <div data-test-subj="ESQLQueryResultsLoading">{loadingSpinner}</div>
            ) : (
              <EuiText size="s" color="subdued" data-test-subj="ESQLQueryResultsEmpty">
                <p>
                  {i18n.translate('xpack.lens.config.ESQLQueryResultsEmpty', {
                    defaultMessage: 'No results to display',
                  })}
                </p>
              </EuiText>
            )}
          </div>
        )}
      </EuiAccordion>
    </EuiFlexItem>
  );
};
