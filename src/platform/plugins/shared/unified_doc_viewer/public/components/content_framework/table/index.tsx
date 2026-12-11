/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { DocViewRenderProps } from '@kbn/unified-doc-viewer/src/services/types';
import { EuiText, useEuiTheme, useResizeObserver } from '@elastic/eui';
import { getFormattedFields } from '@kbn/discover-utils/src/utils/get_formatted_fields';
import { getFlattenedFields } from '@kbn/discover-utils/src/utils/get_flattened_fields';
import { css } from '@emotion/react';
import useWindowSize from 'react-use/lib/useWindowSize';
import { getUnifiedDocViewerServices } from '../../../plugin';
import { FieldRow } from '../../doc_viewer_table/field_row';
import { TableGrid } from '../../doc_viewer_table/table_grid';
import type {
  TableGridAppearance,
  TableGridCellContext,
  TableGridViewport,
} from '../../doc_viewer_table/table_grid/model';
import { FormattedValue } from './components/formatted_value';
import { NamePopoverContent } from './components/name_popover_content';
import { ValuePopoverContent } from './components/value_popover_content';

export type FieldConfigValue = string | number | undefined;

export interface FieldConfiguration {
  title: string;
  formatter?: (value: FieldConfigValue, formattedValue: ReactNode) => ReactNode;
  description?: string;
}

export interface TableFieldConfiguration {
  name: string;
  value: unknown;
  description?: string;
  type?: string;
  valueCellContent: (params?: { truncate?: boolean }) => React.ReactNode;
}

export interface ContentFrameworkTableProps extends Pick<
  DocViewRenderProps,
  'hit' | 'dataView' | 'textBasedHits' | 'filter' | 'onAddColumn' | 'onRemoveColumn' | 'columns'
> {
  fieldNames: string[];
  fieldConfigurations?: Record<string, FieldConfiguration>;
  id: string;
  'data-test-subj'?: string;
}

const CONTENT_FRAMEWORK_TABLE_APPEARANCE = {
  stripes: false,
  rowHover: 'none',
  header: 'shade',
} satisfies Partial<TableGridAppearance>;

// These tables list a few curated fields, so they grow with their rows like the legacy renderer's,
// in a page that scrolls itself. The bound, more than twice the tallest of them, keeps the number of
// mounted rows bounded if a list ever grows that far.
const CONTENT_FRAMEWORK_TABLE_VIEWPORT: TableGridViewport = { mode: 'content', maxHeight: 1500 };

export function ContentFrameworkTable({
  hit,
  fieldNames,
  fieldConfigurations,
  dataView,
  columns,
  id,
  textBasedHits,
  'data-test-subj': dataTestSubj,
  filter,
  onAddColumn,
  onRemoveColumn,
}: ContentFrameworkTableProps) {
  const { euiTheme } = useEuiTheme();
  const {
    fieldsMetadata: { useFieldsMetadata },
    fieldFormats,
  } = getUnifiedDocViewerServices();
  const { fieldsMetadata = {} } = useFieldsMetadata({
    attributes: ['short', 'type'],
    fieldNames,
  });

  const { formattedHit, flattenedHit } = useMemo(
    () => ({
      formattedHit: getFormattedFields(hit, fieldNames, { dataView, fieldFormats }),
      flattenedHit: getFlattenedFields(hit, fieldNames),
    }),
    [dataView, fieldFormats, hit, fieldNames]
  );

  const isEsqlMode = Array.isArray(textBasedHits);
  const [containerRef, setContainerRef] = useState<HTMLDivElement | null>(null);

  useWindowSize(); // trigger re-render on window resize to recalculate the grid container height
  const { width: containerWidth } = useResizeObserver(containerRef);

  const { fields, rows } = useMemo(
    () =>
      fieldNames.reduce(
        (acc, fieldName) => {
          const value = flattenedHit[fieldName];
          const fieldConfiguration = fieldConfigurations?.[fieldName];
          const formattedValue = formattedHit[fieldName];

          if (value == null || value === '') return acc;

          acc.fields[fieldName] = {
            name: fieldConfiguration?.title || fieldName,
            value,
            description: fieldConfiguration?.description,
            valueCellContent: ({ truncate }: { truncate?: boolean } = { truncate: true }) => {
              return fieldConfiguration?.formatter ? (
                <>{fieldConfiguration.formatter(value, formattedValue)}</>
              ) : (
                <FormattedValue value={formattedValue} truncate={truncate} />
              );
            },
          };

          acc.rows.push(
            new FieldRow({
              name: fieldName,
              displayNameOverride: fieldName,
              flattenedValue: value,
              hit,
              dataView,
              fieldFormats,
              isPinned: false,
              dataSource: undefined,
            })
          );

          return acc;
        },
        { fields: {} as Record<string, TableFieldConfiguration>, rows: [] as FieldRow[] }
      ),
    [dataView, fieldConfigurations, fieldFormats, fieldNames, flattenedHit, formattedHit, hit]
  );

  const enrichedFields = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(fields).map(([fieldName, field]) => [
          fieldName,
          {
            ...field,
            description: field.description || fieldsMetadata[fieldName]?.short,
            type: fieldsMetadata[fieldName]?.type,
          },
        ])
      ),
    [fields, fieldsMetadata]
  );

  const cellValueRenderer = useCallback(
    ({ row, columnId }: TableGridCellContext<FieldRow>) => {
      const fieldName = row.name;
      const fieldConfig = fields[fieldName];

      if (!fieldConfig) return null;
      if (columnId === 'name') {
        const rowDataTestSubj = `${dataTestSubj}${fieldConfig.name
          .replace(/ (\w)/g, (_, c) => c.toUpperCase())
          .replace(/^\w/, (c) => c.toUpperCase())}`;

        return (
          <EuiText
            size="xs"
            className="kbnDocViewer__contentFrameworkFieldName"
            css={{ fontWeight: euiTheme.font.weight.bold }}
            data-test-subj={rowDataTestSubj}
          >
            {fieldConfig.name}
          </EuiText>
        );
      }
      return fieldConfig.valueCellContent();
    },
    [fields, dataTestSubj, euiTheme.font.weight.bold]
  );

  const cellPopoverRenderer = useCallback(
    ({ row, columnId }: TableGridCellContext<FieldRow>) => {
      const fieldName = row.name;
      const fieldConfig = enrichedFields[fieldName];
      if (!fieldConfig) return null;
      if (columnId === 'name') {
        return <NamePopoverContent fieldName={fieldName} fieldConfig={fieldConfig} />;
      }
      return <ValuePopoverContent fieldConfig={fieldConfig} />;
    },
    [enrichedFields]
  );

  if (Object.keys(hit.flattened).length === 0) {
    return null;
  }

  return (
    <div
      ref={setContainerRef}
      // EUI Override: .euiDataGrid__virtualized is necessary to prevent a blank space at the bottom of the grid due to an internal height calculation
      css={css`
        .euiDataGrid__virtualized {
          height: auto !important;
        }
        .euiDataGridRow:last-of-type .euiDataGridRowCell {
          border-bottom: none;
        }
      `}
      data-test-subj={dataTestSubj}
    >
      <TableGrid
        data-test-subj="ContentFrameworkTableTableGrid"
        id={id}
        containerWidth={containerWidth}
        rows={rows}
        isEsqlMode={isEsqlMode}
        filter={filter}
        onAddColumn={onAddColumn}
        onRemoveColumn={onRemoveColumn}
        columns={columns}
        renderCell={cellValueRenderer}
        renderCellDetails={cellPopoverRenderer}
        appearance={CONTENT_FRAMEWORK_TABLE_APPEARANCE}
        headerVisibility={false}
        viewport={CONTENT_FRAMEWORK_TABLE_VIEWPORT}
      />
    </div>
  );
}
