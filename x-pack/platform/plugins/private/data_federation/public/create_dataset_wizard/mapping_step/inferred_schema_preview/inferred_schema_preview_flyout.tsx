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
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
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
import { INFERRED_FIELDS_DROPPABLE_ID } from './inferred_schema_preview_table';
import type { InferredSchemaPreviewRow } from './inferred_schema_preview_table';

export interface InferredSchemaPreviewFlyoutProps {
  items: InferredSchemaPreviewRow[];
  overrides: Record<string, string>;
  isLoading: boolean;
  onTypeChange: (fieldName: string, inferredType: string, nextType: string) => void;
  onMapField: (name: string, type: DatasetMappingFieldType) => void;
  onClose: () => void;
}

export const InferredSchemaPreviewFlyout: FunctionComponent<InferredSchemaPreviewFlyoutProps> = ({
  items,
  overrides,
  isLoading,
  onTypeChange,
  onMapField,
  onClose,
}) => {
  const { euiTheme } = useEuiTheme();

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
    <EuiFlyout
      type="push"
      size={430}
      onClose={onClose}
      aria-labelledby="inferredSchemaPreviewFlyoutTitle"
      paddingSize="m"
      data-test-subj="inferredSchemaPreviewFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="xs">
          <h2 id="inferredSchemaPreviewFlyoutTitle">
            {i18n.translate('xpack.dataFederation.inferredSchemaPreviewFlyout.title', {
              defaultMessage: 'Inferred fields preview',
            })}
          </h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('xpack.dataFederation.inferredSchemaPreviewFlyout.description', {
              defaultMessage:
                'Fields detected in your dataset. Drag them to field definitions or click "Map field" to add them.',
            })}
          </p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {isLoading ? (
          <EuiFlexGroup
            justifyContent="center"
            alignItems="center"
            responsive={false}
            gutterSize="s"
          >
            <EuiFlexItem grow={false}>
              <EuiLoadingSpinner size="l" data-test-subj="inferredSchemaPreviewFlyoutLoading" />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="subdued">
                {i18n.translate('xpack.dataFederation.inferredSchemaPreviewFlyout.loadingText', {
                  defaultMessage: 'Inferring schema from dataset...',
                })}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          <EuiDroppable droppableId={INFERRED_FIELDS_DROPPABLE_ID} spacing="none">
            <>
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
                      <EuiPanel paddingSize="s" hasShadow={false} hasBorder>
                        <EuiFlexGroup
                          alignItems="center"
                          gutterSize="s"
                          responsive={false}
                          wrap={false}
                        >
                          <EuiFlexItem grow={false}>
                            <div
                              {...provided.dragHandleProps}
                              aria-label={i18n.translate(
                                'xpack.dataFederation.inferredSchemaPreviewFlyout.dragHandleAriaLabel',
                                {
                                  defaultMessage: 'Drag handle for {fieldName}',
                                  values: { fieldName: item.name },
                                }
                              )}
                            >
                              <EuiIcon type="dragHorizontal" color="subdued" aria-hidden={true} />
                            </div>
                          </EuiFlexItem>
                          <EuiFlexItem
                            css={css`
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
                              flex: 0 0 120px;
                              width: 120px;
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
                                'xpack.dataFederation.inferredSchemaPreviewFlyout.typeSelectAriaLabel',
                                {
                                  defaultMessage: 'Select type for field {fieldName}',
                                  values: { fieldName: item.name },
                                }
                              )}
                              data-test-subj={`inferredSchemaPreviewFlyoutTypeSelect-${item.name}`}
                            />
                          </EuiFlexItem>
                          {isOverridden ? (
                            <EuiFlexItem grow={false}>
                              <EuiToolTip
                                content={i18n.translate(
                                  'xpack.dataFederation.inferredSchemaPreviewFlyout.resetTypeTooltip',
                                  {
                                    defaultMessage: 'Reset to inferred type: {inferredType}',
                                    values: {
                                      inferredType: item.inferredType,
                                    },
                                  }
                                )}
                              >
                                <EuiButtonIcon
                                  iconType="refresh"
                                  size="s"
                                  aria-label={i18n.translate(
                                    'xpack.dataFederation.inferredSchemaPreviewFlyout.resetTypeAriaLabel',
                                    {
                                      defaultMessage: 'Reset type for {fieldName}',
                                      values: { fieldName: item.name },
                                    }
                                  )}
                                  data-test-subj={`inferredSchemaPreviewFlyoutResetType-${item.name}`}
                                  onClick={() =>
                                    onTypeChange(item.name, item.inferredType, item.inferredType)
                                  }
                                />
                              </EuiToolTip>
                            </EuiFlexItem>
                          ) : null}
                          <EuiFlexItem grow={false}>
                            <EuiButtonEmpty
                              size="s"
                              flush="right"
                              data-test-subj={`inferredSchemaPreviewFlyoutMapField-${item.name}`}
                              aria-label={i18n.translate(
                                'xpack.dataFederation.inferredSchemaPreviewFlyout.mapFieldAriaLabel',
                                {
                                  defaultMessage: 'Map field {fieldName}',
                                  values: { fieldName: item.name },
                                }
                              )}
                              onClick={() => handleMapFieldClick(item)}
                            >
                              {i18n.translate(
                                'xpack.dataFederation.inferredSchemaPreviewFlyout.mapFieldButton',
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
              {sortedItems.length === 0 ? (
                <EuiText size="s" color="subdued" textAlign="center">
                  <p>
                    <EuiIcon type="checkCircle" color="success" aria-hidden={true} />{' '}
                    {i18n.translate('xpack.dataFederation.inferredSchemaPreviewFlyout.allMapped', {
                      defaultMessage: 'All fields have been mapped.',
                    })}
                  </p>
                </EuiText>
              ) : null}
            </>
          </EuiDroppable>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};
