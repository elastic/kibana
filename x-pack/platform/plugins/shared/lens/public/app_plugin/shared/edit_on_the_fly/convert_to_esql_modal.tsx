/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { ReactNode } from 'react';
import React, { useCallback, useMemo, useState } from 'react';

import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiIconTip,
  EuiLink,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiMaxBreakpoint,
  useEuiMinBreakpoint,
  useEuiTheme,
} from '@elastic/eui';

import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  CONVERTED_ANNOTATION_QUERY_LIMIT,
  getFailureTooltip,
  getFailureTooltipText,
} from '@kbn/lens-common';
import { layerTypes } from '../../..';

import type { ConvertibleLayer, QueryChoiceByLayerId, LayerType } from './esql_conversion_types';
import { QueryBlock, QueryHeading } from './query_block';
import { DEFAULT_QUERY_CHOICE, hasQueryChoice, QueryChoice } from './query_choice';

const typeLabels: Record<LayerType, (count: number) => string> = {
  data: (count: number) =>
    i18n.translate('xpack.lens.config.visualizationDescription', {
      defaultMessage: '{count, plural, one {Visualization} other {Visualizations}}',
      values: { count },
    }),
  annotations: (count: number) =>
    i18n.translate('xpack.lens.config.annotationDescription', {
      defaultMessage: '{count, plural, one {Annotation} other {Annotations}}',
      values: { count },
    }),
  referenceLine: (count: number) =>
    i18n.translate('xpack.lens.config.referenceLineDescription', {
      defaultMessage: '{count, plural, one {Reference line} other {Reference lines}}',
      values: { count },
    }),
};

export const ConvertToEsqlModal: React.FunctionComponent<{
  layers: ConvertibleLayer[];
  onCancel: () => void;
  /**
   * Callback invoked when user confirms the conversion.
   */
  onConfirm: (queryChoiceByLayerId: QueryChoiceByLayerId) => void;
}> = ({ layers, onCancel, onConfirm }) => {
  const { euiTheme } = useEuiTheme();
  const minBreakpointM = useEuiMinBreakpoint('m');
  const maxBreakpointM = useEuiMaxBreakpoint('m');

  // TODO: Add link to docs
  const esqlLink = (
    <EuiLink href="" target="_blank" external={false}>
      <FormattedMessage
        id="xpack.lens.config.queryModeDescription.esqlLinkText"
        defaultMessage="ES|QL"
      />
    </EuiLink>
  );

  const singleLayer = layers.length === 1 ? layers[0] : undefined;

  const [queryChoiceByLayerId, setQueryChoiceByLayerId] = useState<QueryChoiceByLayerId>(() =>
    Object.fromEntries(
      layers.filter(hasQueryChoice).map(({ id }) => [id, DEFAULT_QUERY_CHOICE] as const)
    )
  );

  const [itemIdToExpandedRowMap, setItemIdToExpandedRowMap] = useState<Record<string, ReactNode>>(
    {}
  );

  const toggleDetails = useCallback(
    (layer: ConvertibleLayer) => {
      const itemIdToExpandedRowMapValues = { ...itemIdToExpandedRowMap };

      if (itemIdToExpandedRowMapValues[layer.id]) {
        delete itemIdToExpandedRowMapValues[layer.id];
      } else {
        itemIdToExpandedRowMapValues[layer.id] = (
          <EuiFlexItem>
            <QueryBlock query={layer.query} />
          </EuiFlexItem>
        );
      }

      setItemIdToExpandedRowMap(itemIdToExpandedRowMapValues);
    },
    [itemIdToExpandedRowMap]
  );

  const columns: Array<EuiBasicTableColumn<ConvertibleLayer>> = useMemo(
    () => [
      {
        field: 'icon',
        name: '',
        width: euiTheme.size.l,
        render: (icon: string) => <EuiIcon type={icon} aria-hidden={true} />,
      },
      {
        field: 'name',
        name: 'Layer',
        width: `${parseInt(euiTheme.size.xl, 10) * 5}px`,
        truncateText: true,
        render: (name: string, layer: ConvertibleLayer) => {
          if (layer.isConvertibleToEsql || layer.type !== layerTypes.DATA) {
            return name;
          }
          const { title, message } = getFailureTooltip(layer.failureReason);
          return (
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiFlexItem grow={false}>{name}</EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIconTip
                  type="warning"
                  color="warning"
                  content={
                    <>
                      <div>{title}</div>
                      <div>{message}</div>
                    </>
                  }
                  iconProps={{
                    'aria-label': getFailureTooltipText(layer.failureReason),
                    'data-test-subj': `lnsEsqlConversionFailureReason-${layer.id}`,
                  }}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          );
        },
      },
      {
        field: 'type',
        name: i18n.translate('xpack.lens.config.layerTypeColumnLabel', {
          defaultMessage: 'Type',
        }),
        truncateText: true,
        render: (type: LayerType) => typeLabels[type](1),
      },
      {
        name: i18n.translate('xpack.lens.config.conversionResultColumnLabel', {
          defaultMessage: 'Result',
        }),
        render: (layer: ConvertibleLayer) => {
          if (layer.type !== layerTypes.DATA && !layer.isConvertibleToEsql) {
            return i18n.translate('xpack.lens.config.layerWillRemainUnchangedLabel', {
              defaultMessage: 'Will remain unchanged',
            });
          }

          return layer.isConvertibleToEsql
            ? i18n.translate('xpack.lens.config.layerWillBeConvertedLabel', {
                defaultMessage: 'Will be converted',
              })
            : i18n.translate('xpack.lens.config.layerCannotBeConvertedLabel', {
                defaultMessage: 'Cannot be converted',
              });
        },
      },
      {
        align: 'right',
        width: euiTheme.size.xxl,
        isExpander: true,
        name: (
          <EuiScreenReaderOnly>
            <p>
              {i18n.translate('xpack.lens.config.expandEsqlPreviewDescription', {
                defaultMessage: 'Expand to view ES|QL query',
              })}
            </p>
          </EuiScreenReaderOnly>
        ),
        render: (layer: ConvertibleLayer) => {
          // only data layers carry a single query preview
          if (!layer.isConvertibleToEsql || layer.type !== layerTypes.DATA) {
            return null;
          }

          const isExpanded = Boolean(itemIdToExpandedRowMap[layer.id]);

          return (
            <EuiToolTip
              content={
                isExpanded
                  ? i18n.translate('xpack.lens.config.collapseAriaLabel', {
                      defaultMessage: 'Collapse',
                    })
                  : i18n.translate('xpack.lens.config.expandAriaLabel', {
                      defaultMessage: 'Expand',
                    })
              }
              disableScreenReaderOutput
            >
              <EuiButtonIcon
                onClick={() => toggleDetails(layer)}
                aria-label={
                  isExpanded
                    ? i18n.translate('xpack.lens.config.collapseAriaLabel', {
                        defaultMessage: 'Collapse',
                      })
                    : i18n.translate('xpack.lens.config.expandAriaLabel', {
                        defaultMessage: 'Expand',
                      })
                }
                iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
              />
            </EuiToolTip>
          );
        },
      },
    ],
    [euiTheme.size.l, euiTheme.size.xl, euiTheme.size.xxl, itemIdToExpandedRowMap, toggleDetails]
  );

  const dataLayers = layers.filter((layer) => layer.type === layerTypes.DATA);
  // Conversion is chart-level because Lens does not support mixing form-based and ES|QL data
  // layers. The table summarizes the outcome instead of offering selections that cannot be
  // honored: every data layer must convert, while annotation and reference-line layers remain
  // in their existing datasource.
  // An annotation layer is only convertible when it has query annotations to convert.
  const hasConvertedQueryAnnotations = layers.some(
    (layer) => layer.type === layerTypes.ANNOTATIONS && layer.isConvertibleToEsql
  );
  const isConfirmButtonEnabled =
    dataLayers.length > 0 && dataLayers.every((layer) => layer.isConvertibleToEsql);

  return (
    <EuiModal
      aria-label={i18n.translate('xpack.lens.config.switchToQueryModeAriaLabel', {
        defaultMessage: 'Convert visualization to ES|QL',
      })}
      onClose={onCancel}
      css={{
        [minBreakpointM]: { minInlineSize: euiTheme.breakpoint.m },
        [maxBreakpointM]: { insetBlockStart: 'auto' },
      }}
      data-test-subj="lnsConvertToEsqlModal"
    >
      <EuiModalHeader>
        <EuiModalHeaderTitle>
          {i18n.translate('xpack.lens.config.switchToQueryModeTitle', {
            defaultMessage: 'Convert visualization to ES|QL',
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiText>
          <p>
            {layers.length === 1 ? (
              <FormattedMessage
                id="xpack.lens.config.queryModeSingleLayerDescription.singleLayerDetail"
                defaultMessage="This visualization will be converted to use an ES|QL query. Learn more about {esqlLink}."
                values={{ esqlLink }}
              />
            ) : (
              <FormattedMessage
                id="xpack.lens.config.queryModeMultiLayerDescription.multiLayerDetail"
                defaultMessage="All data layers and query-based annotations in this visualization will be converted to use ES|QL queries. Static annotations and reference lines will remain unchanged. Learn more about {esqlLink}."
                values={{ esqlLink }}
              />
            )}
          </p>

          {hasConvertedQueryAnnotations ? (
            <>
              <EuiSpacer size="s" />
              <KbnWarningCallout
                size="s"
                data-test-subj="lnsConvertToEsqlAnnotationLimitWarning"
                title={i18n.translate('xpack.lens.config.queryAnnotationLimitWarningTitle', {
                  defaultMessage:
                    'Converted annotation queries return at most the {limit} most recent events. Charts with more matching events can show fewer annotations than before.',
                  values: { limit: CONVERTED_ANNOTATION_QUERY_LIMIT },
                })}
              />
            </>
          ) : null}

          {layers.length > 1 || hasConvertedQueryAnnotations ? <EuiSpacer size="l" /> : null}

          {layers.length > 1 ? (
            <EuiBasicTable
              tableCaption={i18n.translate('xpack.lens.config.layersTableCaption', {
                defaultMessage: 'Layer conversion summary',
              })}
              responsiveBreakpoint={false}
              items={layers}
              itemId="id"
              columns={columns}
              itemIdToExpandedRowMap={itemIdToExpandedRowMap}
            />
          ) : singleLayer && hasQueryChoice(singleLayer) ? (
            <QueryChoice
              layer={singleLayer}
              selectedChoice={queryChoiceByLayerId[singleLayer.id] ?? DEFAULT_QUERY_CHOICE}
              onChange={(choice) =>
                setQueryChoiceByLayerId((current) => ({ ...current, [singleLayer.id]: choice }))
              }
            />
          ) : singleLayer?.isConvertibleToEsql ? (
            <EuiFlexGroup direction="column" gutterSize="s">
              <EuiFlexItem grow={false}>
                <QueryHeading>
                  {i18n.translate('xpack.lens.config.queryPreviewDescription', {
                    defaultMessage: 'Query preview',
                  })}
                </QueryHeading>
              </EuiFlexItem>
              <EuiFlexItem>
                <QueryBlock query={singleLayer.query} />
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : null}
        </EuiText>
      </EuiModalBody>
      <EuiModalFooter css={{ [maxBreakpointM]: { flexWrap: 'wrap' } }}>
        <EuiFlexGroup
          alignItems="center"
          gutterSize="s"
          responsive={false}
          // EUI gives footer children equal widths on small screens: the note gets its own row.
          css={{ marginInlineEnd: 'auto', [maxBreakpointM]: { flexBasis: '100%' } }}
        >
          <EuiIcon type="warning" color={euiTheme.colors.textWarning} aria-hidden />
          <EuiText size="s" color="subdued">
            <FormattedMessage
              id="xpack.lens.config.queryModeWarningFooter"
              defaultMessage="Once you save this visualization, <strong>it can't be converted back.</strong>"
              values={{ strong: (chunks) => <strong>{chunks}</strong> }}
            />
          </EuiText>
        </EuiFlexGroup>
        <EuiButtonEmpty onClick={onCancel} data-test-subj="confirmModalCancelButton">
          {i18n.translate('xpack.lens.config.cancelButtonTextButtonLabel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          onClick={() => onConfirm(queryChoiceByLayerId)}
          isDisabled={!isConfirmButtonEnabled}
          data-test-subj="confirmModalConfirmButton"
        >
          {i18n.translate('xpack.lens.config.switchToQueryModeButtonLabel', {
            defaultMessage: 'Convert to ES|QL',
          })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};
