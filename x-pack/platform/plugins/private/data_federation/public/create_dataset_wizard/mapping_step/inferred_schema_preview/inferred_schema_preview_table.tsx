/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiInMemoryTable,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { DatasetMappingFieldType } from '../../../../common';
import type { InferredField } from './mock_inferred_fields';
import { FieldTypeSuperSelect } from './field_type_super_select';
import {
  applyFieldTypeOverride,
  getEffectiveFieldType,
  isFieldTypeOverridden,
} from './inferred_field_type_options';

const VISIBLE_SCHEMA_ROWS = 8;

export interface InferredSchemaPreviewRow {
  id: string;
  name: string;
  inferredType: string;
  type: string;
}

export interface InferredSchemaPreviewTableProps {
  inferredFields: InferredField[];
  isLoading: boolean;
  onApply: (fields: Array<{ name: string; type: DatasetMappingFieldType }>) => void;
  onMapField: (name: string, type: DatasetMappingFieldType) => void;
  onClose: () => void;
}

export const InferredSchemaPreviewTable: FunctionComponent<InferredSchemaPreviewTableProps> = ({
  inferredFields,
  isLoading,
  onApply,
  onMapField,
  onClose,
}) => {
  const { euiTheme } = useEuiTheme();
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const tableScrollContainerStyles = useMemo(
    () => css`
      max-height: calc(${euiTheme.size.l} + (${VISIBLE_SCHEMA_ROWS} * ${euiTheme.size.xxxl}));
      overflow: auto;
    `,
    [euiTheme.size.l, euiTheme.size.xxxl]
  );

  const typeSelectRowStyles = useMemo(
    () => css`
      width: 100%;
      .euiSuperSelect {
        width: 100%;
      }
    `,
    []
  );

  const items = useMemo<InferredSchemaPreviewRow[]>(
    () =>
      inferredFields.map((field) => ({
        id: field.name,
        name: field.name,
        inferredType: field.inferredType,
        type: getEffectiveFieldType({
          fieldName: field.name,
          inferredType: field.inferredType,
          overrides,
        }),
      })),
    [inferredFields, overrides]
  );

  const handleTypeChange = useCallback(
    (fieldName: string, inferredType: string, nextType: string) => {
      setOverrides((prev) =>
        applyFieldTypeOverride({ overrides: prev, fieldName, inferredType, nextType })
      );
    },
    []
  );

  const handleApply = useCallback(() => {
    const fields = items.map((item) => ({
      name: item.name,
      type: item.type as DatasetMappingFieldType,
    }));
    onApply(fields);
  }, [items, onApply]);

  const resetButtonSlotWidth = euiTheme.size.xl;

  const columns = useMemo<Array<EuiBasicTableColumn<InferredSchemaPreviewRow>>>(
    () => [
      {
        field: 'name',
        name: i18n.translate('xpack.dataFederation.inferredSchemaPreview.fieldColumn', {
          defaultMessage: 'Field',
        }),
        sortable: true,
        truncateText: true,
        width: '40%',
      },
      {
        field: 'type',
        name: i18n.translate('xpack.dataFederation.inferredSchemaPreview.typeColumn', {
          defaultMessage: 'Inferred type',
        }),
        width: '45%',
        render: (_type: string, item: InferredSchemaPreviewRow) => {
          const isOverridden = isFieldTypeOverridden(overrides, item.name);

          return (
            <EuiFlexGroup
              gutterSize="s"
              alignItems="center"
              responsive={false}
              css={typeSelectRowStyles}
            >
              <EuiFlexItem grow css={css`min-width: 0;`}>
                <FieldTypeSuperSelect
                  fullWidth
                  inferredType={item.inferredType}
                  valueOfSelected={item.type}
                  onChange={(nextType) =>
                    handleTypeChange(item.name, item.inferredType, nextType)
                  }
                  aria-label={i18n.translate(
                    'xpack.dataFederation.inferredSchemaPreview.typeSelectAriaLabel',
                    {
                      defaultMessage: 'Select type for field {fieldName}',
                      values: { fieldName: item.name },
                    }
                  )}
                  data-test-subj={`inferredSchemaPreviewTypeSelect-${item.name}`}
                />
              </EuiFlexItem>
              <EuiFlexItem
                grow={false}
                css={css`
                  flex: 0 0 ${resetButtonSlotWidth};
                  width: ${resetButtonSlotWidth};
                `}
              >
                {isOverridden ? (
                  <EuiToolTip
                    content={i18n.translate(
                      'xpack.dataFederation.inferredSchemaPreview.resetTypeTooltip',
                      {
                        defaultMessage: 'Reset to inferred type: {inferredType}',
                        values: { inferredType: item.inferredType },
                      }
                    )}
                  >
                    <EuiButtonIcon
                      iconType="refresh"
                      size="s"
                      aria-label={i18n.translate(
                        'xpack.dataFederation.inferredSchemaPreview.resetTypeAriaLabel',
                        {
                          defaultMessage: 'Reset type for {fieldName}',
                          values: { fieldName: item.name },
                        }
                      )}
                      data-test-subj={`inferredSchemaPreviewResetType-${item.name}`}
                      onClick={() =>
                        handleTypeChange(item.name, item.inferredType, item.inferredType)
                      }
                    />
                  </EuiToolTip>
                ) : null}
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
      {
        name: '',
        width: '15%',
        align: 'right' as const,
        render: (item: InferredSchemaPreviewRow) => (
          <EuiButtonEmpty
            size="s"
            flush="right"
            data-test-subj={`inferredSchemaPreviewMapField-${item.name}`}
            aria-label={i18n.translate(
              'xpack.dataFederation.inferredSchemaPreview.mapFieldAriaLabel',
              {
                defaultMessage: 'Map field {fieldName}',
                values: { fieldName: item.name },
              }
            )}
            onClick={() => onMapField(item.name, item.type as DatasetMappingFieldType)}
          >
            {i18n.translate('xpack.dataFederation.inferredSchemaPreview.mapFieldButton', {
              defaultMessage: 'Map field',
            })}
          </EuiButtonEmpty>
        ),
      },
    ],
    [overrides, handleTypeChange, resetButtonSlotWidth, typeSelectRowStyles, onMapField]
  );

  return (
    <EuiPanel paddingSize="m" color="subdued" hasBorder={false} data-test-subj="inferredSchemaPreviewPanel">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h4>
              {i18n.translate('xpack.dataFederation.inferredSchemaPreview.title', {
                defaultMessage: 'Inferred fields preview',
              })}
            </h4>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonIcon
            iconType="cross"
            aria-label={i18n.translate(
              'xpack.dataFederation.inferredSchemaPreview.closeAriaLabel',
              { defaultMessage: 'Close inferred schema preview' }
            )}
            data-test-subj="inferredSchemaPreviewClose"
            onClick={onClose}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        <p>
          {i18n.translate('xpack.dataFederation.inferredSchemaPreview.description', {
            defaultMessage:
              'These fields were inferred from the dataset. You can override types before applying them to your schema.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />

      {isLoading ? (
        <EuiFlexGroup justifyContent="center" alignItems="center" responsive={false} gutterSize="s">
          <EuiFlexItem grow={false}>
            <EuiLoadingSpinner size="l" data-test-subj="inferredSchemaPreviewLoading" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              {i18n.translate('xpack.dataFederation.inferredSchemaPreview.loadingText', {
                defaultMessage: 'Inferring schema from dataset...',
              })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <>
          <div css={tableScrollContainerStyles} data-test-subj="inferredSchemaPreviewTableScroll">
            <EuiInMemoryTable<InferredSchemaPreviewRow>
              items={items}
              itemId="id"
              columns={columns}
              pagination={false}
              sorting={{ sort: { field: 'name', direction: 'asc' } }}
              tableLayout="fixed"
              responsiveBreakpoint={false}
              data-test-subj="inferredSchemaPreviewTable"
              tableCaption={i18n.translate(
                'xpack.dataFederation.inferredSchemaPreview.tableCaption',
                { defaultMessage: 'Preview of inferred schema fields and their types' }
              )}
            />
          </div>
          <EuiSpacer size="m" />
          <EuiFlexGroup gutterSize="s" justifyContent="flexEnd" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty
                onClick={onClose}
                data-test-subj="inferredSchemaPreviewCancel"
              >
                {i18n.translate('xpack.dataFederation.inferredSchemaPreview.cancelButton', {
                  defaultMessage: 'Cancel',
                })}
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                fill
                iconType="check"
                onClick={handleApply}
                data-test-subj="inferredSchemaPreviewApply"
              >
                {i18n.translate('xpack.dataFederation.inferredSchemaPreview.applyButton', {
                  defaultMessage: 'Apply inferred schema',
                })}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </>
      )}
    </EuiPanel>
  );
};
