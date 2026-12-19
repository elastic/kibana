/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FunctionComponent } from 'react';
import React, { useCallback, useMemo } from 'react';
import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiDraggable,
  EuiDroppable,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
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
import { FieldTypeSuperSelect } from './field_type_super_select';
import { isFieldTypeOverridden } from './inferred_field_type_options';

export const INFERRED_FIELDS_DROPPABLE_ID = 'inferred-fields';

export interface InferredSchemaPreviewRow {
  id: string;
  name: string;
  inferredType: string;
  type: string;
}

export interface InferredSchemaPreviewTableProps {
  items: InferredSchemaPreviewRow[];
  overrides: Record<string, string>;
  isLoading: boolean;
  onTypeChange: (fieldName: string, inferredType: string, nextType: string) => void;
  onMapField: (name: string, type: DatasetMappingFieldType) => void;
  onClose: () => void;
}

export const InferredSchemaPreviewTable: FunctionComponent<InferredSchemaPreviewTableProps> = ({
  items,
  overrides,
  isLoading,
  onTypeChange,
  onMapField,
  onClose,
}) => {
  const { euiTheme } = useEuiTheme();

  const scrollContainerStyles = useMemo(
    () => css`
      flex: 1 1 auto;
      overflow: auto;
    `,
    []
  );

  const panelStyles = useMemo(
    () => css`
      display: flex;
      flex-direction: column;
      max-height: min(calc(100vh - 420px), 400px);
    `,
    []
  );

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => a.name.localeCompare(b.name)),
    [items]
  );

  const handleMapFieldClick = useCallback(
    (item: InferredSchemaPreviewRow) => {
      onMapField(item.name, item.type as DatasetMappingFieldType);
    },
    [onMapField]
  );

  return (
    <EuiPanel
      paddingSize="m"
      color="subdued"
      hasBorder={false}
      css={panelStyles}
      data-test-subj="inferredSchemaPreviewPanel"
    >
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
            color="text"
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
              'Fields detected in your dataset. Move them to field definitions to keep them defined, or leave them to be inferred at query time.',
          })}
        </p>
      </EuiText>
      <EuiSpacer size="m" />

      {isLoading ? (
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          responsive={false}
          gutterSize="s"
        >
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
        <div css={scrollContainerStyles} data-test-subj="inferredSchemaPreviewTableScroll">
          <EuiDroppable
            droppableId={INFERRED_FIELDS_DROPPABLE_ID}
            spacing="none"
          >
            {sortedItems.map((item, index) => {
              const isOverridden = isFieldTypeOverridden(overrides, item.name);
              return (
                <EuiDraggable
                  key={item.id}
                  draggableId={item.id}
                  index={index}
                  customDragHandle
                  hasInteractiveChildren
                  usePortal
                  spacing="s"
                >
                  {(provided) => (
                    <EuiPanel paddingSize="s" hasShadow={false}>
                      <EuiFlexGroup
                        alignItems="center"
                        gutterSize="s"
                        responsive={false}
                      >
                        <EuiFlexItem grow={false}>
                          <div
                            {...provided.dragHandleProps}
                            aria-label={i18n.translate(
                              'xpack.dataFederation.inferredSchemaPreview.dragHandleAriaLabel',
                              {
                                defaultMessage: 'Drag handle for {fieldName}',
                                values: { fieldName: item.name },
                              }
                            )}
                          >
                            <EuiIcon
                              type="dragHorizontal"
                              color="subdued"
                              aria-hidden={true}
                            />
                          </div>
                        </EuiFlexItem>
                        <EuiFlexItem
                          grow={false}
                          css={css`
                            flex: 0 0 120px;
                            width: 120px;
                            min-width: 0;
                          `}
                        >
                          <EuiText size="s" className="eui-textTruncate">
                            {item.name}
                          </EuiText>
                        </EuiFlexItem>
                        <EuiFlexItem
                          grow={false}
                          css={css`
                            flex: 0 0 130px;
                            width: 130px;
                          `}
                        >
                          <FieldTypeSuperSelect
                            fullWidth
                            inferredType={item.inferredType}
                            valueOfSelected={item.type}
                            onChange={(nextType) =>
                              onTypeChange(item.name, item.inferredType, nextType)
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
                            flex: 0 0 ${euiTheme.size.xl};
                            width: ${euiTheme.size.xl};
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
                                  onTypeChange(
                                    item.name,
                                    item.inferredType,
                                    item.inferredType
                                  )
                                }
                              />
                            </EuiToolTip>
                          ) : null}
                        </EuiFlexItem>
                        <EuiFlexItem
                          grow={false}
                          css={css`
                            margin-left: auto;
                          `}
                        >
                          <EuiButtonEmpty
                            size="s"
                            data-test-subj={`inferredSchemaPreviewMapField-${item.name}`}
                            aria-label={i18n.translate(
                              'xpack.dataFederation.inferredSchemaPreview.mapFieldAriaLabel',
                              {
                                defaultMessage: 'Map field {fieldName}',
                                values: { fieldName: item.name },
                              }
                            )}
                            onClick={() => handleMapFieldClick(item)}
                          >
                            {i18n.translate(
                              'xpack.dataFederation.inferredSchemaPreview.mapFieldButton',
                              { defaultMessage: 'Map field' }
                            )}
                          </EuiButtonEmpty>
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiPanel>
                  )}
                </EuiDraggable>
              );
            })}
          </EuiDroppable>
        </div>
      )}
    </EuiPanel>
  );
};
