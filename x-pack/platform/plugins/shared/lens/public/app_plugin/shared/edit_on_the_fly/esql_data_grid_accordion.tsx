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
  EuiSpacer,
  EuiFlexItem,
  EuiNotificationBadge,
  useEuiTheme,
} from '@elastic/eui';
import type { AggregateQuery } from '@kbn/es-query';
import { ESQLDataGrid } from '@kbn/esql-datagrid/public';
import type { ESQLDataGridAttrs } from './helpers';

interface ESQLDataGridAccordionProps {
  isAccordionOpen: boolean;
  dataGridAttrs?: ESQLDataGridAttrs;
  query?: AggregateQuery;
  isTableView: boolean;
  isApproximate: boolean;
  /** Set when rendered inside a padded panel, which already provides the content inset. */
  isEmbedded?: boolean;
  setIsAccordionOpen: (flag: boolean) => void;
  onAccordionToggleCb: (status: boolean) => void;
}

export const ESQLDataGridAccordion = ({
  isAccordionOpen,
  dataGridAttrs,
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
  return (
    <EuiFlexItem
      grow={isAccordionOpen ? 1 : false}
      data-test-subj="ESQLQueryResults"
      css={css`
        .euiAccordion__childWrapper {
          flex: ${isAccordionOpen ? 1 : 'none'};
        }
        border-bottom: ${euiTheme.border.thin};
      `}
    >
      <EuiAccordion
        id="esql-results"
        css={[
          !isEmbedded &&
            css`
              .euiAccordion__triggerWrapper {
                padding-inline: ${euiTheme.size.base};
              }
            `,
          css`
            .euiAccordion__children {
              display: flex;
              flex-direction: column;
              height: 100%;
              padding: ${isEmbedded ? 0 : `0 ${euiTheme.size.base}`};
            }
            .euiDataGrid__virtualized {
              /* Prevents the horizontal scrollbar from toggling on/off as the accordion's
             * height-animating ancestor resizes, which otherwise feeds back into EUI's
             * column-width/ResizeObserver calculation and can hang the tab. */
              overflow-x: scroll !important;
            }
          `,
        ]}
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
          <EuiNotificationBadge size="m" color="subdued">
            {dataGridAttrs?.rows.length ?? 0}
          </EuiNotificationBadge>
        }
      >
        {isAccordionOpen && dataGridAttrs && query && (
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
            <EuiSpacer />
          </>
        )}
      </EuiAccordion>
    </EuiFlexItem>
  );
};
