/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import React, { Fragment, useEffect, useMemo } from 'react';
import { omit, snakeCase } from 'lodash';
import type { CustomAnnotationTooltip } from '@elastic/charts';
import { AnnotationDomainType, LineAnnotation, Position, RectAnnotation } from '@elastic/charts';
import moment from 'moment';
import type { UseEuiTheme } from '@elastic/eui';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type {
  EventAnnotationOutput,
  ManualPointEventAnnotationArgs,
  ManualRangeEventAnnotationRow,
  PointEventAnnotationRow,
} from '@kbn/event-annotation-plugin/common';
import type { FieldFormat, FormatFactory } from '@kbn/field-formats-plugin/common';
import { getResolvedAnnotationColor } from '@kbn/event-annotation-common';
import type { Datatable, DatatableColumn, DatatableRow } from '@kbn/expressions-plugin/common';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { css } from '@emotion/react';
import type { MergedAnnotation } from '../../common';
import { AnnotationIcon, hasIcon, Marker, MarkerBody } from '../helpers';
import { mapVerticalToHorizontalPlacement, LINES_MARKER_SIZE } from '../helpers';
import { getLineAnnotationChartId } from '../helpers/annotation_click';
import { getExtraFields } from '../helpers/get_extra_fields';

export interface AnnotationsProps {
  groupedLineAnnotations: MergedAnnotation[];
  rangeAnnotations: ManualRangeEventAnnotationRow[];
  /** Whether the pointer is over a range annotation outside the plot area, which makes them opaque and extends them over the plot area */
  isRangeAnnotationsHovered: boolean;
  onRangeAnnotationHoverChange: (id: string, isHovered: boolean) => void;
  columns?: DatatableColumn[];
  formatFactory: FormatFactory;
  timeFormat?: string;
  isHorizontal: boolean;
  paddingMap: Partial<Record<Position, number>>;
  simpleView?: boolean;
  minInterval?: number;
  isBarChart?: boolean;
  outsideDimension: number;
}

const TooltipAnnotationDetails = ({
  row,
  extraFields,
}: {
  row: DatatableRow;
  extraFields: Array<{
    key: string;
    name: string;
    formatter: FieldFormat | undefined;
  }>;
}) => {
  return extraFields.length > 0 ? (
    <div css={styles.tooltipExtraFields}>
      {extraFields.map((field) => (
        <EuiFlexGroup gutterSize="s" key={`${field.key}-${field.name}`}>
          <EuiFlexItem css={styles.tooltipExtraFieldsKey}>{field.name}:</EuiFlexItem>
          <EuiFlexItem css={styles.tooltipExtraFieldsValue}>
            {field.formatter ? field.formatter.convertToText(row[field.key]) : row[field.key]}
          </EuiFlexItem>
        </EuiFlexGroup>
      ))}
    </div>
  ) : null;
};

const DISPLAYED_COUNT_OF_ROWS = 5;

const createCustomTooltip =
  (
    rows: PointEventAnnotationRow[],
    formatFactory: FormatFactory,
    columns: DatatableColumn[] | undefined,
    timeFormat: string,
    isDarkMode: boolean
  ): CustomAnnotationTooltip =>
  () => {
    // Each annotation reports its own overflow on one of its rows, so sum across the bucket.
    const skippedCountFromRequest = rows.reduce((sum, row) => sum + (row.skippedCount || 0), 0);
    const displayedSkippedCount =
      rows.length > DISPLAYED_COUNT_OF_ROWS ? rows.length - DISPLAYED_COUNT_OF_ROWS : 0;
    const skippedCount = skippedCountFromRequest + displayedSkippedCount;

    return (
      <EuiPanel
        color="plain"
        hasShadow={false}
        hasBorder={false}
        paddingSize="none"
        borderRadius="none"
        css={styles.tooltip}
      >
        <div css={styles.tooltipRows}>
          {rows.slice(0, DISPLAYED_COUNT_OF_ROWS).map((row, index) => {
            const extraFields = getExtraFields(row, formatFactory, columns);
            const resolvedColor = getResolvedAnnotationColor({
              color: row.color,
              isDarkMode,
            });

            return (
              // Rows of one bucket can share an id and a timestamp (several events at the same time).
              <Fragment key={`${row.id}-${row.time}-${index}`}>
                {index > 0 && (
                  <>
                    <EuiSpacer size="xs" />
                    <EuiHorizontalRule margin="none" />
                    <EuiSpacer size="xs" />
                  </>
                )}
                <div css={styles.tooltipRow}>
                  <EuiFlexGroup gutterSize="xs">
                    <EuiFlexItem grow={false}>
                      <AnnotationIcon
                        type={hasIcon(row.icon) ? row.icon : 'empty'}
                        color={resolvedColor}
                      />
                    </EuiFlexItem>
                    <EuiFlexItem>
                      <EuiTitle size="xxxs">
                        <h6>{row.label}</h6>
                      </EuiTitle>
                      <EuiFlexItem>{moment(row.time).format(timeFormat)}</EuiFlexItem>
                      <TooltipAnnotationDetails
                        key={snakeCase(row.time)}
                        row={row}
                        extraFields={extraFields}
                      />
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </div>
              </Fragment>
            );
          })}
        </div>
        {skippedCount ? (
          <div css={styles.tooltipSkippedCount}>
            <EuiSpacer size="xs" />
            <EuiHorizontalRule margin="none" />
            <EuiSpacer size="xs" />
            <div css={styles.tooltipRow}>
              <FormattedMessage
                id="expressionXY.annotations.skippedCount"
                defaultMessage="+{value} more…"
                values={{ value: skippedCount }}
              />
            </div>
          </div>
        ) : null}
      </EuiPanel>
    );
  };

function getCommonProperty<T, K extends keyof ManualPointEventAnnotationArgs>(
  configArr: ManualPointEventAnnotationArgs[],
  propertyName: K,
  fallbackValue: T
) {
  const firstStyle = configArr[0][propertyName];
  if (configArr.every((config) => firstStyle === config[propertyName])) {
    return firstStyle;
  }
  return fallbackValue;
}

const getCommonStyles = (configArr: ManualPointEventAnnotationArgs[], isDarkMode: boolean) => {
  const commonColor = getCommonProperty<ManualPointEventAnnotationArgs['color'], 'color'>(
    configArr,
    'color',
    undefined
  );
  return {
    color: getResolvedAnnotationColor({
      color: commonColor,
      isDarkMode,
    }),
    lineWidth: getCommonProperty(configArr, 'lineWidth', 1),
    lineStyle: getCommonProperty(configArr, 'lineStyle', 'solid'),
    textVisibility: getCommonProperty(configArr, 'textVisibility', false),
  };
};

export const isRangeAnnotation = (row: DatatableRow): row is ManualRangeEventAnnotationRow =>
  'type' in row && row.type === 'range';

export const getRangeAnnotations = (datatable: Datatable) =>
  datatable.rows.filter(
    (row): row is ManualRangeEventAnnotationRow => 'type' in row && row.type === 'range'
  );

export const OUTSIDE_RECT_ANNOTATION_WIDTH = 8;
export const OUTSIDE_RECT_ANNOTATION_WIDTH_SUGGESTION = 2;

export const getAnnotationsGroupedByInterval = (
  annotations: PointEventAnnotationRow[],
  configs: EventAnnotationOutput[] | undefined,
  columns: DatatableColumn[] | undefined,
  formatFactory: FormatFactory,
  timeFormat: string,
  isDarkMode: boolean
) => {
  const visibleGroupedConfigs = annotations.reduce<Record<string, PointEventAnnotationRow[]>>(
    (acc, current) => {
      const timebucket = moment(current.timebucket).valueOf();
      return {
        ...acc,
        [timebucket]: acc[timebucket] ? [...acc[timebucket], current] : [current],
      };
    },
    {}
  );
  return Object.entries(visibleGroupedConfigs).map(([timebucket, rowsPerBucket]) => {
    const firstRow = rowsPerBucket[0];
    const resolvedRowColor = getResolvedAnnotationColor({
      color: firstRow.color,
      isDarkMode,
    });

    const config = configs?.find((c) => c.id === firstRow.id);
    const textField = firstRow.textField || (config && 'textField' in config && config.textField);
    const label = getAnnotationLabel({ row: firstRow, textField, columns, formatFactory });
    const mergedAnnotation: MergedAnnotation = {
      ...firstRow,
      color: resolvedRowColor,
      label,
      icon: firstRow.icon || 'triangle',
      timebucket: Number(timebucket),
      position: 'bottom',
      customTooltip: createCustomTooltip(
        rowsPerBucket,
        formatFactory,
        columns,
        timeFormat,
        isDarkMode
      ),
      isGrouped: false,
      rows: rowsPerBucket,
    };
    if (rowsPerBucket.length > 1) {
      const commonStyles = getCommonStyles(rowsPerBucket, isDarkMode);
      const count = rowsPerBucket.length;
      return {
        ...mergedAnnotation,
        ...commonStyles,
        label: i18n.translate('expressionXY.annotations.groupedMarkerAriaLabel', {
          defaultMessage: '{count, plural, one {# event annotation} other {# event annotations}}',
          values: { count },
        }),
        isGrouped: true,
        icon: String(count),
      };
    }
    return mergedAnnotation;
  });
};

const getAnnotationLabel = ({
  row,
  textField,
  columns,
  formatFactory,
}: {
  row: DatatableRow;
  textField?: string;
  columns?: DatatableColumn[];
  formatFactory: FormatFactory;
}): string => {
  if (!textField || !(`field:${textField}` in row)) return row.label;
  const params = columns?.find((column) => column.id === `field:${textField}`)?.meta.params;
  if (params) return formatFactory(params).convertToText(row[`field:${textField}`]);
  return row.textField ? String(row[`field:${textField}`] ?? '') : row.label;
};

// todo: remove when closed https://github.com/elastic/elastic-charts/issues/1647
RectAnnotation.displayName = 'RectAnnotation';

export const Annotations = ({
  groupedLineAnnotations,
  rangeAnnotations,
  onRangeAnnotationHoverChange,
  columns,
  formatFactory,
  timeFormat,
  isHorizontal,
  paddingMap,
  simpleView,
  minInterval,
  isBarChart,
  outsideDimension,
}: AnnotationsProps) => {
  // TEMPORARY: always show the extended bands, ignoring the hover state
  const isRangeAnnotationsHovered = true;
  const { colorMode } = useEuiTheme();
  const isDarkMode = colorMode === 'DARK';

  // The tooltips are stable components, as the chart would otherwise remount them, and so lose the hover, on every render
  const rangeTooltips = useMemo(
    () =>
      Object.fromEntries(
        rangeAnnotations.map((row) => {
          const { id, time, color } = row;
          const label = getAnnotationLabel({
            row,
            textField: row.textField,
            columns,
            formatFactory,
          });
          const extraFields = getExtraFields(row, formatFactory, columns);
          const resolvedColor = getResolvedAnnotationColor({ color, isDarkMode, isRange: true });
          // A transparent annotation is an area to hover, which has nothing to show
          const Tooltip: CustomAnnotationTooltip = isFullyTransparent(resolvedColor)
            ? () => (
                <RangeAnnotationHoverSignal id={id} onHoverChange={onRangeAnnotationHoverChange} />
              )
            : () => (
                <EuiPanel
                  color="plain"
                  hasShadow={false}
                  hasBorder={false}
                  paddingSize="none"
                  borderRadius="none"
                  css={styles.tooltip}
                >
                  <RangeAnnotationHoverSignal
                    id={id}
                    onHoverChange={onRangeAnnotationHoverChange}
                  />
                  <div css={styles.tooltipRow}>
                    <EuiFlexGroup gutterSize="xs">
                      <EuiFlexItem grow={false}>
                        <EuiIcon
                          type="stopFill"
                          color={withoutAlpha(resolvedColor)}
                          aria-hidden={true}
                        />
                      </EuiFlexItem>
                      <EuiFlexItem>
                        <EuiTitle size="xxxs">
                          <h6>{label}</h6>
                        </EuiTitle>
                        <EuiFlexItem>{moment(time).format(timeFormat)}</EuiFlexItem>
                        <TooltipAnnotationDetails row={row} extraFields={extraFields} />
                      </EuiFlexItem>
                    </EuiFlexGroup>
                  </div>
                  {row.skippedCount ? (
                    <div css={styles.tooltipSkippedCount}>
                      <EuiSpacer size="xs" />
                      <EuiHorizontalRule margin="none" />
                      <EuiSpacer size="xs" />
                      <div css={styles.tooltipRow}>
                        <FormattedMessage
                          id="expressionXY.annotations.skippedCount"
                          defaultMessage="+{value} more…"
                          values={{ value: row.skippedCount }}
                        />
                      </div>
                    </div>
                  ) : null}
                </EuiPanel>
              );
          return [id, Tooltip];
        })
      ),
    [rangeAnnotations, isDarkMode, timeFormat, onRangeAnnotationHoverChange, columns, formatFactory]
  );

  return (
    <>
      {groupedLineAnnotations.map((annotation) => {
        const markerPositionVertical = Position.Top;
        const hasReducedPadding = paddingMap[markerPositionVertical] === LINES_MARKER_SIZE;
        const { timebucket, time, isGrouped, id: configId } = annotation;
        const strokeWidth = simpleView ? 1 : annotation.lineWidth || 1;
        const id = getLineAnnotationChartId(configId, time);
        const markerBodyLabel =
          !simpleView && !isGrouped && annotation.textVisibility && !hasReducedPadding
            ? annotation.label
            : undefined;
        return (
          <LineAnnotation
            id={id}
            key={id}
            domainType={AnnotationDomainType.XDomain}
            marker={
              !simpleView ? (
                <Marker
                  {...{
                    config: omit(annotation, 'rows'),
                    isHorizontal: !isHorizontal,
                    hasReducedPadding,
                    label: !isGrouped ? annotation.label : undefined,
                    rotateClassName: isHorizontal ? 'xyAnnotationIcon_rotate90' : undefined,
                  }}
                />
              ) : undefined
            }
            markerBody={
              markerBodyLabel ? (
                <MarkerBody label={markerBodyLabel} isHorizontal={!isHorizontal} />
              ) : undefined
            }
            markerPosition={
              isHorizontal
                ? mapVerticalToHorizontalPlacement(markerPositionVertical)
                : markerPositionVertical
            }
            dataValues={[
              {
                dataValue: isGrouped
                  ? moment(
                      isBarChart && minInterval ? timebucket + minInterval / 2 : timebucket
                    ).valueOf()
                  : moment(time).valueOf(),
                details: annotation.label,
              },
            ]}
            customTooltip={annotation.customTooltip}
            placement="bottom"
            style={{
              line: {
                strokeWidth,
                stroke: getResolvedAnnotationColor({
                  color: annotation.color,
                  isDarkMode,
                }),
                dash:
                  annotation.lineStyle === 'dashed'
                    ? [strokeWidth * 3, strokeWidth]
                    : annotation.lineStyle === 'dotted'
                      ? [strokeWidth, strokeWidth]
                      : undefined,
                opacity: 1,
              },
            }}
          />
        );
      })}
      {rangeAnnotations.map((row) => {
        const { id, time, color, endTime, outside } = row;
        const label = getAnnotationLabel({ row, textField: row.textField, columns, formatFactory });
        const resolvedColor = getResolvedAnnotationColor({
          color,
          isDarkMode,
          isRange: true,
        });
        // Translucent annotations outside the plot area all become opaque when the pointer is over any of them
        const fill =
          outside && isRangeAnnotationsHovered && !isFullyTransparent(resolvedColor)
            ? withoutAlpha(resolvedColor)
            : resolvedColor;
        return (
          <RectAnnotation
            id={id}
            key={id}
            customTooltip={rangeTooltips[id]}
            dataValues={[
              {
                coordinates: {
                  x0: moment(time).valueOf(),
                  x1: moment(endTime).valueOf(),
                },
                details: label,
              },
            ]}
            style={{ fill, opacity: 1 }}
            outside={Boolean(outside)}
            outsideDimension={outsideDimension}
          />
        );
      })}
      {/* The same annotations are extended over the chart, above its series, while they are all opaque */}
      {isRangeAnnotationsHovered
        ? rangeAnnotations.map(({ id, label, time, color, endTime, outside }) => {
            const resolvedColor = getResolvedAnnotationColor({
              color,
              isDarkMode,
              isRange: true,
            });
            if (!outside || isFullyTransparent(resolvedColor)) {
              return null;
            }
            return (
              <RectAnnotation
                id={`${id}-extended`}
                key={`${id}-extended`}
                dataValues={[
                  {
                    coordinates: {
                      x0: moment(time).valueOf(),
                      x1: moment(endTime).valueOf(),
                    },
                    details: label,
                  },
                ]}
                style={{
                  fill: withoutAlpha(resolvedColor),
                  opacity: EXTENDED_ANNOTATION_OPACITY,
                }}
                zIndex={EXTENDED_ANNOTATION_Z_INDEX}
                hideTooltips
              />
            );
          })
        : null}
    </>
  );
};

// How opaque the extension of the hovered annotations over the chart is, and its z-index to be drawn above the series
const EXTENDED_ANNOTATION_OPACITY = 0.6;
const EXTENDED_ANNOTATION_Z_INDEX = 1;

const RGBA_COLOR = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/;
const HEX_COLOR_WITH_ALPHA = /^(#[0-9a-f]{6})[0-9a-f]{2}$/i;

/** Returns the color without its transparency, which is the same color when it has none. */
export const withoutAlpha = (color: string): string => {
  const rgba = RGBA_COLOR.exec(color);
  if (rgba) {
    return `rgb(${rgba[1]}, ${rgba[2]}, ${rgba[3]})`;
  }
  return HEX_COLOR_WITH_ALPHA.exec(color)?.[1] ?? color;
};

/** Whether the color is fully transparent, which makes its annotation an area which can only be hovered. */
export const isFullyTransparent = (color: string): boolean => {
  const rgba = RGBA_COLOR.exec(color);
  return color === 'transparent' || (rgba !== null && Number(rgba[4]) === 0);
};

/**
 * Reports to the chart that the pointer is over the range annotation for as long as its tooltip,
 * which the chart shows only on hover, is shown.
 */
const RangeAnnotationHoverSignal = ({
  id,
  onHoverChange,
}: {
  id: string;
  onHoverChange: (id: string, isHovered: boolean) => void;
}) => {
  useEffect(() => {
    onHoverChange(id, true);
    return () => onHoverChange(id, false);
  }, [id, onHoverChange]);
  return null;
};

const styles = {
  tooltip: css({
    borderRadius: '0 !important',
  }),
  tooltipRows: css({
    // maxHeight: '60vh',
    overflowY: 'hidden',
  }),
  tooltipRow: ({ euiTheme }: UseEuiTheme) =>
    css({
      fontWeight: euiTheme.font.weight.regular,
      padding: `${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.s}`,
      borderRadius: '0 !important',
    }),
  tooltipExtraFields: ({ euiTheme }: UseEuiTheme) =>
    css({
      color: euiTheme.colors.darkShade,
      marginTop: euiTheme.size.s,
    }),
  tooltipExtraFieldsKey: css({
    overflowWrap: 'anywhere',
    hyphens: 'auto',
  }),
  tooltipExtraFieldsValue: css({
    textAlign: 'right',
    overflowWrap: 'anywhere',
    hyphens: 'auto',
  }),
  tooltipSkippedCount: ({ euiTheme }: UseEuiTheme) =>
    css({
      position: 'relative',
      textAlign: 'right',
      fontWeight: euiTheme.font.weight.regular,
    }),
};
