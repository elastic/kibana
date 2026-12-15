/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isFieldLensCompatible } from '@kbn/visualization-ui-components';
import React, { useCallback, useEffect, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { EuiSwitchEvent } from '@elastic/eui';
import {
  EuiFormRow,
  EuiSwitch,
  EuiButtonGroup,
  EuiSpacer,
  euiPaletteColorBlind,
  useEuiTheme,
} from '@elastic/eui';
import {
  IconSelectSetting,
  DimensionEditorSection,
  NameInput,
  ColorPicker,
  LineStyleSettings,
  TextDecorationSetting,
  FieldPicker,
  type QueryInputServices,
} from '@kbn/visualization-ui-components';
import type { FieldOptionValue, FieldOption } from '@kbn/visualization-ui-components';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { DatatableColumn } from '@kbn/expressions-plugin/common';
import { useExistingFieldsReader } from '@kbn/unified-field-list/src/hooks/use_existing_fields';
import moment from 'moment';
import { htmlIdGenerator } from '@elastic/eui';
import type {
  AvailableAnnotationIcon,
  EventAnnotationConfig,
  EsqlEventAnnotationConfig,
  PointInTimeEventAnnotationConfig,
  QueryPointEventAnnotationConfig,
} from '@kbn/event-annotation-common';
import {
  getResolvedAnnotationColor,
  isAutoAnnotationColor,
  isEsqlAnnotationConfig,
} from '@kbn/event-annotation-common';
import { isQueryAnnotationConfig, isRangeAnnotationConfig } from '../..';
import { defaultAnnotationLabel, getColumnFieldOptions, getRangeToPointOverrides } from './helpers';
import { annotationsIconSet } from './icon_set';
import { sanitizeProperties } from './helpers';
import { TooltipFieldsEditor, TooltipSection } from './tooltip_annotation_panel';
import { ConfigPanelManualAnnotation } from './manual_annotation_panel';
import { ConfigPanelQueryAnnotation } from './query_annotation_panel';

export interface Props {
  annotation: EventAnnotationConfig;
  onAnnotationChange: (annotation: EventAnnotationConfig) => void;
  /** Required unless `hideQueryBasedControls` is set — only query-based annotations read from the data view */
  dataView?: DataView;
  getDefaultRangeEnd: (rangeStart: string) => string;
  calendarClassName?: string;
  queryInputServices: QueryInputServices;
  appName: string;
  /**
   * Hides data-view-dependent controls. ES|QL controls can be supplied separately.
   */
  hideQueryBasedControls?: boolean;
  esql?: {
    /** Result columns of the annotation query, offered when text decoration is set to Field. */
    columns: DatatableColumn[];
    /** True until the columns of the saved query are known; bound fields are not flagged as missing meanwhile. */
    isLoadingColumns?: boolean;
    renderControls: (
      annotation: EsqlEventAnnotationConfig,
      onChange: (annotation: EsqlEventAnnotationConfig) => void
    ) => React.ReactNode;
  };
}

export const idPrefix = htmlIdGenerator()();

const AnnotationEditorControls = ({
  annotation: currentAnnotation,
  onAnnotationChange,
  dataView,
  getDefaultRangeEnd,
  calendarClassName,
  queryInputServices,
  appName,
  hideQueryBasedControls,
  esql,
}: Props) => {
  const { hasFieldData } = useExistingFieldsReader();
  const { colorMode } = useEuiTheme();

  const isQueryBased = isQueryAnnotationConfig(currentAnnotation);
  const isEsqlBased = isEsqlAnnotationConfig(currentAnnotation);
  const isRange =
    isRangeAnnotationConfig(currentAnnotation) ||
    (isEsqlBased && 'endTimeColumn' in currentAnnotation);
  const isDarkMode = colorMode === 'DARK';
  const defaultColor = getResolvedAnnotationColor({
    color: currentAnnotation.color,
    isDarkMode,
    isRange,
  });

  const [queryInputShouldOpen, setQueryInputShouldOpen] = React.useState(false);
  useEffect(() => {
    setQueryInputShouldOpen(!isQueryBased);
  }, [isQueryBased]);

  const update = useCallback(
    <T extends EventAnnotationConfig>(newAnnotation: Partial<T> | undefined) => {
      if (!newAnnotation) return;

      onAnnotationChange(sanitizeProperties({ ...currentAnnotation, ...newAnnotation }));
    },
    [currentAnnotation, onAnnotationChange]
  );

  const currentLineConfig = useMemo(() => {
    if (isRange) {
      return;
    }
    return {
      lineStyle: currentAnnotation.lineStyle,
      lineWidth: currentAnnotation.lineWidth,
    };
  }, [currentAnnotation, isRange]);

  return (
    <>
      <DimensionEditorSection
        title={i18n.translate('eventAnnotationComponents.xyChart.placement', {
          defaultMessage: 'Placement',
        })}
      >
        {(!hideQueryBasedControls || esql) && (
          <EuiFormRow
            label={i18n.translate(
              'eventAnnotationComponents.xyChart.annotationDate.placementType',
              {
                defaultMessage: 'Placement type',
              }
            )}
            display="rowCompressed"
            fullWidth
          >
            <EuiButtonGroup
              legend={i18n.translate(
                'eventAnnotationComponents.xyChart.annotationDate.placementType',
                {
                  defaultMessage: 'Placement type',
                }
              )}
              data-test-subj="lns-xyAnnotation-placementType"
              name="placementType"
              buttonSize="compressed"
              options={[
                {
                  id: `lens_xyChart_annotation_manual`,
                  label: i18n.translate('eventAnnotationComponents.xyChart.annotation.manual', {
                    defaultMessage: 'Static date',
                  }),
                  'data-test-subj': 'lnsXY_annotation_manual',
                },
                // Query annotations need a data view; ES|QL annotations carry their own query,
                // so a data view chart can offer both.
                ...(hideQueryBasedControls
                  ? []
                  : [
                      {
                        id: `lens_xyChart_annotation_query`,
                        label: i18n.translate(
                          'eventAnnotationComponents.xyChart.annotation.query',
                          {
                            defaultMessage: 'Custom query',
                          }
                        ),
                        'data-test-subj': 'lnsXY_annotation_query',
                      },
                    ]),
                ...(esql
                  ? [
                      {
                        id: 'lens_xyChart_annotation_esql',
                        label: i18n.translate(
                          'eventAnnotationComponents.esqlAnnotation.placementLabel',
                          {
                            defaultMessage: 'ES|QL',
                          }
                        ),
                        'data-test-subj': 'lnsXY_annotation_esql',
                      },
                    ]
                  : []),
              ]}
              idSelected={`lens_xyChart_annotation_${currentAnnotation?.type}`}
              onChange={(id) => {
                const typeFromId = id.replace(
                  'lens_xyChart_annotation_',
                  ''
                ) as EventAnnotationConfig['type'];
                if (currentAnnotation?.type === typeFromId) {
                  return;
                }
                if (typeFromId === 'esql' && esql) {
                  return onAnnotationChange(
                    sanitizeProperties({
                      ...currentAnnotation,
                      type: 'esql',
                      query: { esql: '' },
                      timeColumn: '',
                      // a query annotation's time field belongs to its data view, not to the new query
                      timeField: undefined,
                      key: { type: 'point_in_time' },
                      ...(isRange ? getRangeToPointOverrides(currentAnnotation) : {}),
                    })
                  );
                }
                if (typeFromId === 'query') {
                  // Coming from a range, manual or ES|QL, requires some additional resets
                  const additionalRangeResets = isRange
                    ? getRangeToPointOverrides(currentAnnotation)
                    : {};
                  return update({
                    type: typeFromId,
                    timeField:
                      (dataView?.timeFieldName ||
                        // fallback to the first avaiable date field in the dataView
                        dataView?.fields
                          .filter(isFieldLensCompatible)
                          .find(({ type: fieldType }) => fieldType === 'date')?.displayName) ??
                      '',
                    key: { type: 'point_in_time' },
                    ...additionalRangeResets,
                  });
                }
                // From query or ES|QL to manual annotation; an ES|QL range also resets its range styling
                return update<PointInTimeEventAnnotationConfig>({
                  type: 'manual',
                  key: { type: 'point_in_time', timestamp: moment().toISOString() },
                  ...(isRange ? getRangeToPointOverrides(currentAnnotation) : {}),
                });
              }}
              isFullWidth
            />
          </EuiFormRow>
        )}
        {isEsqlBased ? (
          esql?.renderControls(currentAnnotation, (annotation) =>
            onAnnotationChange(sanitizeProperties(annotation))
          )
        ) : isQueryBased ? (
          dataView ? (
            <ConfigPanelQueryAnnotation
              annotation={currentAnnotation}
              onChange={update}
              dataView={dataView}
              queryInputShouldOpen={queryInputShouldOpen}
              queryInputServices={queryInputServices}
              appName={appName}
            />
          ) : null
        ) : (
          <ConfigPanelManualAnnotation
            annotation={currentAnnotation}
            onChange={update}
            getDefaultRangeEnd={getDefaultRangeEnd}
            calendarClassName={calendarClassName}
          />
        )}
      </DimensionEditorSection>
      <DimensionEditorSection
        title={i18n.translate('eventAnnotationComponents.xyChart.appearance', {
          defaultMessage: 'Appearance',
        })}
      >
        <NameInput
          value={currentAnnotation?.label || defaultAnnotationLabel}
          defaultValue={defaultAnnotationLabel}
          onChange={(value) => {
            update({ label: value });
          }}
        />
        {isRange &&
          isEsqlBased && (
            // Ranges have no text decoration, so their label comes straight from a result column
            <EuiFormRow
              label={i18n.translate('eventAnnotationComponents.esqlAnnotation.labelFieldLabel', {
                defaultMessage: 'Label field',
              })}
              display="columnCompressed"
              fullWidth
            >
              <FieldPicker
                activeField={
                  currentAnnotation.textColumn
                    ? {
                        label: currentAnnotation.textColumn,
                        value: { type: 'field', field: currentAnnotation.textColumn },
                      }
                    : undefined
                }
                options={getColumnFieldOptions(
                  esql?.columns ?? [],
                  'lnsXY-annotation-fieldOption-'
                )}
                onChoose={(choice: FieldOptionValue | undefined) => {
                  if (choice) update<EsqlEventAnnotationConfig>({ textColumn: choice.field });
                }}
                onDelete={() => update<EsqlEventAnnotationConfig>({ textColumn: undefined })}
                isClearable
                fieldIsInvalid={Boolean(
                  !esql?.isLoadingColumns &&
                  currentAnnotation.textColumn &&
                  !(esql?.columns ?? []).some(({ name }) => name === currentAnnotation.textColumn)
                )}
                data-test-subj="lnsXY-annotation-esql-range-label-field-picker"
              />
            </EuiFormRow>
          )}
        {!isRange && (
          <>
            <IconSelectSetting<AvailableAnnotationIcon>
              currentIcon={currentAnnotation.icon}
              setIcon={(icon) => update({ icon })}
              defaultIcon="triangle"
              customIconSet={annotationsIconSet}
            />
            <TextDecorationSetting
              idPrefix={idPrefix}
              setConfig={
                isEsqlBased
                  ? (config) =>
                      update<EsqlEventAnnotationConfig>({
                        textVisibility: config.textVisibility,
                        // Selecting "Field" sends no textField: keep the bound column
                        ...('textField' in config ? { textColumn: config.textField } : {}),
                      })
                  : update
              }
              currentConfig={
                isEsqlBased
                  ? {
                      textVisibility: currentAnnotation.textVisibility,
                      textField: currentAnnotation.textColumn,
                    }
                  : currentAnnotation
              }
              isQueryBased={isQueryBased || isEsqlBased}
            >
              {(textDecorationSelected) => {
                if (textDecorationSelected !== 'field') {
                  return null;
                }
                if (isEsqlBased) {
                  const selectedColumn = currentAnnotation.textColumn;
                  const columns = esql?.columns ?? [];
                  return (
                    <>
                      <EuiSpacer size="xs" />
                      <FieldPicker
                        activeField={
                          selectedColumn
                            ? {
                                label: selectedColumn,
                                value: { type: 'field', field: selectedColumn },
                              }
                            : undefined
                        }
                        options={getColumnFieldOptions(columns, 'lnsXY-annotation-fieldOption-')}
                        onChoose={(choice: FieldOptionValue | undefined) => {
                          if (choice) {
                            update<EsqlEventAnnotationConfig>({
                              textColumn: choice.field,
                              textVisibility: true,
                            });
                          }
                        }}
                        fieldIsInvalid={Boolean(
                          !esql?.isLoadingColumns &&
                          selectedColumn &&
                          !columns.some(({ name }) => name === selectedColumn)
                        )}
                        data-test-subj="lnsXY-annotation-esql-text-decoration-field-picker"
                        autoFocus={!selectedColumn}
                      />
                    </>
                  );
                }
                if (!dataView) {
                  return null;
                }
                const options = dataView.fields
                  .filter(isFieldLensCompatible)
                  .filter(({ displayName, type }) => displayName && type !== 'document')
                  .map(
                    (field) =>
                      ({
                        label: field.displayName,
                        value: {
                          type: 'field',
                          field: field.name,
                          dataType: field.type,
                        },
                        exists: hasFieldData(dataView.id!, field.name),
                        compatible: true,
                        'data-test-subj': `lnsXY-annotation-fieldOption-${field.name}`,
                      }) as FieldOption<FieldOptionValue>
                  );
                const selectedField = (currentAnnotation as QueryPointEventAnnotationConfig)
                  .textField;

                const fieldIsValid = selectedField
                  ? Boolean(dataView.getFieldByName(selectedField))
                  : true;

                return (
                  <>
                    <EuiSpacer size="xs" />
                    <FieldPicker
                      activeField={
                        selectedField
                          ? {
                              label: selectedField,
                              value: { type: 'field', field: selectedField },
                            }
                          : undefined
                      }
                      options={options}
                      onChoose={function (choice: FieldOptionValue | undefined): void {
                        if (choice) {
                          update({ textField: choice.field, textVisibility: true });
                        }
                      }}
                      fieldIsInvalid={!fieldIsValid}
                      data-test-subj="lnsXY-annotation-query-based-text-decoration-field-picker"
                      autoFocus={!selectedField}
                    />
                  </>
                );
              }}
            </TextDecorationSetting>
            <LineStyleSettings
              idPrefix={idPrefix}
              setConfig={update}
              currentConfig={currentLineConfig}
            />
          </>
        )}
        {isRange && (
          <EuiFormRow
            label={i18n.translate('eventAnnotationComponents.xyChart.fillStyle', {
              defaultMessage: 'Fill',
            })}
            display="columnCompressed"
            fullWidth
          >
            <EuiButtonGroup
              legend={i18n.translate('eventAnnotationComponents.xyChart.fillStyle', {
                defaultMessage: 'Fill',
              })}
              data-test-subj="lns-xyAnnotation-fillStyle"
              name="fillStyle"
              buttonSize="compressed"
              options={[
                {
                  id: `lens_xyChart_fillStyle_inside`,
                  label: i18n.translate('eventAnnotationComponents.xyChart.fillStyle.inside', {
                    defaultMessage: 'Inside',
                  }),
                  'data-test-subj': 'lnsXY_fillStyle_inside',
                },
                {
                  id: `lens_xyChart_fillStyle_outside`,
                  label: i18n.translate('eventAnnotationComponents.xyChart.fillStyle.outside', {
                    defaultMessage: 'Outside',
                  }),
                  'data-test-subj': 'lnsXY_fillStyle_inside',
                },
              ]}
              idSelected={`lens_xyChart_fillStyle_${
                Boolean(currentAnnotation?.outside) ? 'outside' : 'inside'
              }`}
              onChange={(id) => {
                update({
                  outside: id === `lens_xyChart_fillStyle_outside`,
                });
              }}
              isFullWidth
            />
          </EuiFormRow>
        )}

        <ColorPicker
          overwriteColor={
            currentAnnotation.color && !isAutoAnnotationColor(currentAnnotation.color)
              ? currentAnnotation.color
              : undefined
          }
          isClearable={false}
          defaultColor={defaultColor}
          showAlpha={isRange}
          setConfig={update}
          disableHelpTooltip
          label={i18n.translate('eventAnnotationComponents.xyChart.lineColor.label', {
            defaultMessage: 'Color',
          })}
          swatches={euiPaletteColorBlind()}
        />
        <ConfigPanelGenericSwitch
          label={i18n.translate('eventAnnotationComponents.xyChart.annotation.hide', {
            defaultMessage: 'Hide annotation',
          })}
          data-test-subj="lns-annotations-hide-annotation"
          value={Boolean(currentAnnotation.isHidden)}
          onChange={(ev) => update({ isHidden: ev.target.checked })}
        />
      </DimensionEditorSection>
      {isQueryBased && currentAnnotation && dataView && (
        <DimensionEditorSection
          title={i18n.translate('eventAnnotationComponents.xyChart.tooltip', {
            defaultMessage: 'Tooltip',
          })}
        >
          <EuiFormRow
            display="rowCompressed"
            fullWidth
            label={i18n.translate('eventAnnotationComponents.xyChart.annotation.tooltip', {
              defaultMessage: 'Show additional fields',
            })}
          >
            <TooltipSection
              currentConfig={currentAnnotation}
              setConfig={update}
              dataView={dataView}
            />
          </EuiFormRow>
        </DimensionEditorSection>
      )}
      {isEsqlBased && esql && currentAnnotation && (
        <DimensionEditorSection
          title={i18n.translate('eventAnnotationComponents.xyChart.tooltip', {
            defaultMessage: 'Tooltip',
          })}
        >
          <EuiFormRow
            display="rowCompressed"
            fullWidth
            label={i18n.translate('eventAnnotationComponents.xyChart.annotation.tooltip', {
              defaultMessage: 'Show additional fields',
            })}
          >
            <TooltipFieldsEditor
              extraFields={currentAnnotation.extraColumns}
              onChange={(extraColumns) => update<EsqlEventAnnotationConfig>({ extraColumns })}
              options={getColumnFieldOptions(esql.columns, 'lnsXY-annotation-tooltip-fieldOption-')}
              isFieldValid={(fieldName) =>
                Boolean(esql.isLoadingColumns) ||
                esql.columns.some(({ name }) => name === fieldName)
              }
            />
          </EuiFormRow>
        </DimensionEditorSection>
      )}
    </>
  );
};

const ConfigPanelGenericSwitch = ({
  label,
  ['data-test-subj']: dataTestSubj,
  value,
  onChange,
}: {
  label: string;
  'data-test-subj': string;
  value: boolean;
  onChange: (event: EuiSwitchEvent) => void;
}) => (
  <EuiFormRow label={label} display="columnCompressed" fullWidth>
    <EuiSwitch
      compressed
      label={label}
      showLabel={false}
      data-test-subj={dataTestSubj}
      checked={value}
      onChange={onChange}
    />
  </EuiFormRow>
);

// eslint-disable-next-line import/no-default-export
export default AnnotationEditorControls;
