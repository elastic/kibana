/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, type ReactNode } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiScreenReaderOnly,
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

const MIN_FIELD_COLUMN_WIDTH = 120;
// Rough sizing: average character width, plus cell padding and the field type icon.
const FIELD_NAME_CHAR_WIDTH = 7;
const FIELD_NAME_EXTRA_WIDTH = 56;
const DOCUMENT_COLUMN_WIDTH = 200;
const formatValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export interface TransposedDatasetPreviewProps {
  result: DatasetPreviewResult;
  /** Extra controls rendered above the table. */
  toolbarControls?: ReactNode;
}

/**
 * Prototype view: one row per field and one column per document. The header row and the field
 * column stay in place while the documents scroll.
 */
export const TransposedDatasetPreview = ({
  result: { columns, rows },
  toolbarControls,
}: TransposedDatasetPreviewProps) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize } = useEuiFontSize('s');
  const scrollBarStyles = useEuiScrollBar();

  const fieldColumnWidth = useMemo(
    () =>
      Math.max(
        MIN_FIELD_COLUMN_WIDTH,
        ...columns.map(({ name }) => name.length * FIELD_NAME_CHAR_WIDTH + FIELD_NAME_EXTRA_WIDTH)
      ),
    [columns]
  );
  const documents = useMemo(
    () => rows.map((values, index) => ({ id: `document-${index}`, number: index + 1, values })),
    [rows]
  );

  const styles = useMemo(() => {
    const stickyCell = css`
      position: sticky;
      background-color: ${euiTheme.colors.backgroundBasePlain};
    `;
    return {
      scrollContainer: css`
        font-size: ${fontSize};
        ${scrollBarStyles}
        /* The border is not part of the scrolled content, so it always marks where the area ends. */
        border-block-end: ${euiTheme.border.thin};
        /* Keeps the sticky z-indexes local, so they only layer within this table. */
        isolation: isolate;
      `,
      // EuiTableRowCell already draws the row dividers; the scroll container draws the closing
      // line, so the last row would double it.
      lastRowCell: css`
        border-block-end: none;
      `,
      // The header draws the line below itself (see headerLine), so the first row must not add its own.
      firstRowCell: css`
        border-block-start: none;
      `,
      // Collapsed table borders do not stick with the cell, so the line is drawn as a shadow.
      headerLine: css`
        box-shadow: inset 0 -${euiTheme.border.width.thin} 0 0 ${euiTheme.border.color};
      `,
      // Opaque and layered above the rows and the sticky field column, so scrolled content is covered.
      headerCell: css`
        ${stickyCell}
        inset-block-start: 0;
        z-index: 2;
      `,
      cornerCell: css`
        ${stickyCell}
        inset-block-start: 0;
        inset-inline-start: 0;
        z-index: 3;
      `,
      fieldCell: css`
        ${stickyCell}
        inset-inline-start: 0;
        z-index: 1;
      `,
      fieldContent: css`
        min-inline-size: 0;
      `,
      // Cuts overflowing text at its end and shows an ellipsis there.
      truncatedText: css`
        min-inline-size: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      `,
    };
  }, [euiTheme, fontSize, scrollBarStyles]);

  return (
    <div data-test-subj="createDatasetWizardPreviewTransposedGrid" css={passThroughStyles}>
      {toolbarControls ? (
        <EuiFlexGroup
          justifyContent="flexEnd"
          responsive={false}
          gutterSize="s"
          css={fixedSizeStyles}
        >
          <EuiFlexItem grow={false}>{toolbarControls}</EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      <div css={[scrollAreaStyles, getMinScrollAreaStyles(columns.length), styles.scrollContainer]}>
        <EuiTable
          tableLayout="fixed"
          // Kibana defaults tables to inline scrolling; this table scrolls in its own container instead.
          scrollableInline={false}
          responsiveBreakpoint={false}
          style={{ inlineSize: fieldColumnWidth + documents.length * DOCUMENT_COLUMN_WIDTH }}
          aria-label={i18n.translate('xpack.dataFederation.transposedPreview.ariaLabel', {
            defaultMessage: 'Dataset preview with one column per document',
          })}
        >
          <EuiTableHeader>
            <EuiTableHeaderCell
              css={[styles.cornerCell, styles.headerLine]}
              width={fieldColumnWidth}
            >
              <EuiScreenReaderOnly>
                <span>
                  {i18n.translate('xpack.dataFederation.transposedPreview.fieldColumn', {
                    defaultMessage: 'Field',
                  })}
                </span>
              </EuiScreenReaderOnly>
            </EuiTableHeaderCell>
            {documents.map(({ id, number }) => (
              <EuiTableHeaderCell
                key={id}
                css={[styles.headerCell, styles.headerLine]}
                width={DOCUMENT_COLUMN_WIDTH}
              >
                {i18n.translate('xpack.dataFederation.transposedPreview.documentColumn', {
                  defaultMessage: 'Document {number}',
                  values: { number },
                })}
              </EuiTableHeaderCell>
            ))}
          </EuiTableHeader>
          <EuiTableBody>
            {columns.map(({ name, meta }, fieldIndex) => {
              const iconType = getFieldIconType({
                name,
                type: meta.type,
                esTypes: meta.esType ? [meta.esType] : undefined,
              });
              const isLastRow = fieldIndex === columns.length - 1;
              const rowCellStyles = [
                fieldIndex === 0 ? styles.firstRowCell : undefined,
                isLastRow ? styles.lastRowCell : undefined,
              ];
              return (
                <EuiTableRow key={name}>
                  <EuiTableRowCell
                    css={[styles.fieldCell, ...rowCellStyles]}
                    valign="middle"
                    textOnly={false}
                  >
                    <EuiFlexGroup
                      css={styles.fieldContent}
                      alignItems="center"
                      gutterSize="xs"
                      responsive={false}
                    >
                      {iconType !== 'unknown' ? (
                        <EuiFlexItem grow={false}>
                          <FieldTypeToken type={iconType} />
                        </EuiFlexItem>
                      ) : null}
                      <EuiFlexItem css={styles.truncatedText} grow={false}>
                        <span title={name}>{name}</span>
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </EuiTableRowCell>
                  {documents.map(({ id, values }) => {
                    const value = formatValue(values[fieldIndex]);
                    return (
                      <EuiTableRowCell
                        key={id}
                        css={rowCellStyles}
                        valign="middle"
                        textOnly={false}
                      >
                        <span css={styles.truncatedText} title={value}>
                          {value}
                        </span>
                      </EuiTableRowCell>
                    );
                  })}
                </EuiTableRow>
              );
            })}
          </EuiTableBody>
        </EuiTable>
      </div>
    </div>
  );
};
