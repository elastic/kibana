/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
  EuiToolTip,
  useEuiFontSize,
  useEuiScrollBar,
  useEuiTheme,
} from '@elastic/eui';
import { FieldIcon, getFieldIconType, getFieldTypeName } from '@kbn/field-utils';
import { i18n } from '@kbn/i18n';

import type { DatasetPreviewResult } from './use_dataset_preview';

const MIN_FIELD_COLUMN_WIDTH = 120;
// Rough sizing: average character width, plus cell padding and the field type icon.
const FIELD_NAME_CHAR_WIDTH = 7;
const FIELD_NAME_EXTRA_WIDTH = 56;
const DOCUMENT_COLUMN_WIDTH = 200;
// Room left under the table for the wizard navigation buttons, so the whole step fits on screen.
const VIEWPORT_BOTTOM_RESERVED = 120;
const MIN_SCROLL_HEIGHT = 200;

const getScrollParent = (element: HTMLElement): HTMLElement | null => {
  let parent = element.parentElement;
  while (parent) {
    const { overflowY } = window.getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
    parent = parent.parentElement;
  }
  return null;
};

const formatValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export interface TransposedDatasetPreviewProps {
  result: DatasetPreviewResult;
  /** Extra controls rendered above the table. */
  toolbarControls?: ReactNode;
  /** Caps the table height; a shorter table takes the height of its rows. */
  maxHeight: number;
}

/**
 * Prototype view: one row per field and one column per document. The header row and the field
 * column stay in place while the documents scroll.
 */
export const TransposedDatasetPreview = ({
  result: { columns, rows },
  toolbarControls,
  maxHeight,
}: TransposedDatasetPreviewProps) => {
  const { euiTheme } = useEuiTheme();
  const { fontSize } = useEuiFontSize('s');
  const scrollBarStyles = useEuiScrollBar();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [availableHeight, setAvailableHeight] = useState(maxHeight);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const scrollParent = getScrollParent(container);

    // Measured against the scroll position at the top of the area, so scrolling doesn't change it.
    const updateAvailableHeight = () => {
      const { top } = container.getBoundingClientRect();
      const parentRect = scrollParent?.getBoundingClientRect();
      const offsetInArea = parentRect
        ? top - parentRect.top + (scrollParent?.scrollTop ?? 0)
        : top + window.scrollY;
      const areaHeight = parentRect
        ? Math.min(scrollParent?.clientHeight ?? 0, window.innerHeight - parentRect.top)
        : window.innerHeight;
      const space = areaHeight - offsetInArea - VIEWPORT_BOTTOM_RESERVED;
      setAvailableHeight(Math.min(maxHeight, Math.max(MIN_SCROLL_HEIGHT, space)));
    };

    updateAvailableHeight();
    window.addEventListener('resize', updateAvailableHeight);
    const resizeObserver = new ResizeObserver(updateAvailableHeight);
    resizeObserver.observe(scrollParent ?? document.body);
    return () => {
      window.removeEventListener('resize', updateAvailableHeight);
      resizeObserver.disconnect();
    };
  }, [maxHeight]);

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
    const lineColor = euiTheme.border.color;
    const stickyCell = css`
      position: sticky;
      background-color: ${euiTheme.colors.backgroundBasePlain};
    `;
    return {
      scrollContainer: css`
        max-block-size: ${availableHeight}px;
        overflow: auto;
        font-size: ${fontSize};
        ${scrollBarStyles}
      `,
      // Sticky cells would lose a regular border while scrolling, so the lines are drawn as shadows.
      headerCell: css`
        ${stickyCell}
        inset-block-start: 0;
        z-index: 2;
        box-shadow: inset 0 -1px 0 ${lineColor};
      `,
      cornerCell: css`
        ${stickyCell}
        inset-block-start: 0;
        inset-inline-start: 0;
        z-index: 3;
        box-shadow: inset 0 -1px 0 ${lineColor};
      `,
      fieldCell: css`
        ${stickyCell}
        inset-inline-start: 0;
        z-index: 1;
        box-shadow: inset 0 -1px 0 ${lineColor};
        vertical-align: middle;
      `,
      cell: css`
        box-shadow: inset 0 -1px 0 ${lineColor};
        vertical-align: middle;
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
  }, [euiTheme, fontSize, availableHeight, scrollBarStyles]);

  return (
    <div data-test-subj="createDatasetWizardPreviewTransposedGrid">
      {toolbarControls ? (
        <EuiFlexGroup justifyContent="flexEnd" responsive={false} gutterSize="s">
          <EuiFlexItem grow={false}>{toolbarControls}</EuiFlexItem>
        </EuiFlexGroup>
      ) : null}
      <div ref={scrollContainerRef} css={styles.scrollContainer}>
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
            <EuiTableHeaderCell css={styles.cornerCell} width={fieldColumnWidth}>
              <EuiScreenReaderOnly>
                <span>
                  {i18n.translate('xpack.dataFederation.transposedPreview.fieldColumn', {
                    defaultMessage: 'Field',
                  })}
                </span>
              </EuiScreenReaderOnly>
            </EuiTableHeaderCell>
            {documents.map(({ id, number }) => (
              <EuiTableHeaderCell key={id} css={styles.headerCell} width={DOCUMENT_COLUMN_WIDTH}>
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
              return (
                <EuiTableRow key={name}>
                  <EuiTableRowCell css={styles.fieldCell} valign="middle" textOnly={false}>
                    <EuiFlexGroup
                      css={styles.fieldContent}
                      alignItems="center"
                      gutterSize="xs"
                      responsive={false}
                    >
                      {iconType !== 'unknown' ? (
                        <EuiFlexItem grow={false}>
                          <EuiToolTip
                            content={getFieldTypeName(iconType)}
                            disableScreenReaderOutput
                          >
                            <FieldIcon type={iconType} />
                          </EuiToolTip>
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
                      <EuiTableRowCell key={id} css={styles.cell} valign="middle" textOnly={false}>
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
