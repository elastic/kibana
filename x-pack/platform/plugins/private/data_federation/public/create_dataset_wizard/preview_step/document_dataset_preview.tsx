/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFieldSearch,
  EuiFlexItem,
  EuiPagination,
  EuiSpacer,
  EuiTable,
  EuiTableBody,
  EuiTableHeader,
  EuiTableHeaderCell,
  EuiTableRow,
  EuiTableRowCell,
  useEuiFontSize,
  useEuiScrollBar,
  useEuiTheme,
} from '@elastic/eui';
import { getFieldIconType } from '@kbn/field-utils';
import { i18n } from '@kbn/i18n';

import {
  fixedSizeStyles,
  getMinScrollAreaStyles,
  passThroughStyles,
  scrollAreaStyles,
} from '../fill_height_styles';
import { FieldTypeToken } from './field_type_token';
import type { DatasetPreviewResult } from './use_dataset_preview';

const FIELD_COLUMN_WIDTH_PERCENT = 35;

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return `[${value.map(String).join(', ')}]`;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export interface DocumentDatasetPreviewProps {
  result: DatasetPreviewResult;
}

/**
 * Prototype view: one document at a time, laid out like the Discover document viewer, with
 * pagination to switch between documents.
 */
export const DocumentDatasetPreview = ({
  result: { columns, rows },
}: DocumentDatasetPreviewProps) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('s');
  const scrollBarStyles = useEuiScrollBar();
  const [searchQuery, setSearchQuery] = useState('');
  const [requestedDocumentIndex, setRequestedDocumentIndex] = useState(0);

  // The preview can be refreshed with fewer rows than the page the user was on.
  const documentIndex = Math.min(requestedDocumentIndex, Math.max(rows.length - 1, 0));
  const documentRow = rows[documentIndex];

  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const fields = useMemo(
    () =>
      columns
        .map(({ name, meta }, fieldIndex) => ({
          name,
          value: documentRow?.[fieldIndex],
          iconType: getFieldIconType({
            name,
            type: meta.type,
            esTypes: meta.esType ? [meta.esType] : undefined,
          }),
        }))
        .filter(({ name }) => name.toLowerCase().includes(normalizedSearchQuery)),
    [columns, documentRow, normalizedSearchQuery]
  );

  const styles = useMemo(() => {
    return {
      scrollContainer: css`
        font-size: ${fontSize};
        ${scrollBarStyles}
        /* The border is not part of the scrolled content, so it always marks where the area ends. */
        border-block-end: ${euiTheme.border.thin};
        /* Keeps the header's z-index local, so it only layers over the rows of this table. */
        isolation: isolate;
      `,
      // EuiTableRowCell already draws the row dividers; the scroll container draws the closing
      // line, so the last row would double it.
      lastRowCell: css`
        border-block-end: none;
      `,
      // The header draws the line below itself (see headerCell), so the first row must not add its own.
      firstRowCell: css`
        border-block-start: none;
      `,
      // Opaque and layered above the rows (and positioned content in them, like the field icons),
      // so rows scrolling underneath are covered.
      headerCell: css`
        position: sticky;
        inset-block-start: 0;
        z-index: 1;
        background-color: ${euiTheme.colors.backgroundBasePlain};
        /* Collapsed table borders do not stick with the cell, so the line is drawn as a shadow. */
        box-shadow: inset 0 -${euiTheme.border.width.thin} 0 0 ${euiTheme.border.color};
      `,
      // The field and the value share one line height, so the icon and name sit on the value's first line.
      // Sizes are set explicitly rather than inherited, since table cells can restyle inherited text.
      fieldContent: css`
        min-block-size: ${lineHeight};
        font-size: ${fontSize};
        line-height: ${lineHeight};
      `,
      value: css`
        overflow-wrap: anywhere;
        font-size: ${fontSize};
        line-height: ${lineHeight};
      `,
    };
  }, [euiTheme, fontSize, lineHeight, scrollBarStyles]);

  return (
    <div data-test-subj="createDatasetWizardPreviewDocument" css={passThroughStyles}>
      <EuiFlexGroup alignItems="center" responsive={false} gutterSize="m" css={fixedSizeStyles}>
        <EuiFlexItem>
          <EuiFieldSearch
            fullWidth
            compressed
            incremental
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={i18n.translate('xpack.dataFederation.documentPreview.searchPlaceholder', {
              defaultMessage: 'Search field names',
            })}
            aria-label={i18n.translate('xpack.dataFederation.documentPreview.searchAriaLabel', {
              defaultMessage: 'Search field names',
            })}
            data-test-subj="createDatasetWizardPreviewDocumentSearch"
          />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiPagination
            compressed
            aria-label={i18n.translate('xpack.dataFederation.documentPreview.paginationLabel', {
              defaultMessage: 'Document pagination',
            })}
            pageCount={rows.length}
            activePage={documentIndex}
            onPageClick={setRequestedDocumentIndex}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" css={fixedSizeStyles} />
      <div css={[scrollAreaStyles, getMinScrollAreaStyles(fields.length), styles.scrollContainer]}>
        <EuiTable
          tableLayout="fixed"
          // Kibana defaults tables to inline scrolling; this table scrolls in its own container instead.
          scrollableInline={false}
          responsiveBreakpoint={false}
          aria-label={i18n.translate('xpack.dataFederation.documentPreview.ariaLabel', {
            defaultMessage: 'Fields and values of the selected document',
          })}
        >
          <EuiTableHeader>
            <EuiTableHeaderCell css={styles.headerCell} width={`${FIELD_COLUMN_WIDTH_PERCENT}%`}>
              {i18n.translate('xpack.dataFederation.documentPreview.fieldColumn', {
                defaultMessage: 'Field',
              })}
            </EuiTableHeaderCell>
            <EuiTableHeaderCell css={styles.headerCell}>
              {i18n.translate('xpack.dataFederation.documentPreview.valueColumn', {
                defaultMessage: 'Value',
              })}
            </EuiTableHeaderCell>
          </EuiTableHeader>
          <EuiTableBody>
            {fields.map(({ name, value, iconType }, fieldIndex) => {
              const cellStyles = [
                fieldIndex === 0 ? styles.firstRowCell : undefined,
                fieldIndex === fields.length - 1 ? styles.lastRowCell : undefined,
              ];
              return (
                <EuiTableRow key={name}>
                  <EuiTableRowCell css={cellStyles} valign="top" textOnly={false}>
                    <EuiFlexGroup
                      css={styles.fieldContent}
                      alignItems="center"
                      gutterSize="s"
                      responsive={false}
                    >
                      {iconType !== 'unknown' ? (
                        <EuiFlexItem grow={false}>
                          <FieldTypeToken type={iconType} />
                        </EuiFlexItem>
                      ) : null}
                      <EuiFlexItem css={styles.value} grow={false}>
                        <span>{name}</span>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiTableRowCell>
                  <EuiTableRowCell css={cellStyles} valign="top" textOnly={false}>
                    <span css={styles.value}>{formatValue(value)}</span>
                  </EuiTableRowCell>
                </EuiTableRow>
              );
            })}
          </EuiTableBody>
        </EuiTable>
      </div>
    </div>
  );
};
