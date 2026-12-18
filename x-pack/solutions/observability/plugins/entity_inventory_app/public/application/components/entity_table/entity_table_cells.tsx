/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiScreenReaderOnly, EuiText } from '@elastic/eui';
import { css } from '@emotion/react';
import moment from 'moment';
import type {
  DynamicMetricUnit,
  ESQLValue,
  MetricSeriesPoint,
  OutputColumnKind,
} from '@kbn/entity-inventory-plugin/common';
import { formatCellValue } from '../../utils/format_cell_value';
import { formatMetricValue } from '../../utils/format_metric_value';
import { MetricSparkline } from '../sparklines/metric_sparkline';
import {
  ALERT_COUNT_UNKNOWN_LABEL,
  METRIC_NOT_AVAILABLE_LABEL,
  NO_VALUE_LABEL,
  getActiveAlertsBadgeLabel,
} from './translations';

/** Placeholder for a cell without a value; screen readers hear "No value". */
export const EmptyCellValue = () => (
  <EuiText color="subdued" size="s">
    <span aria-hidden={true}>-</span>
    <EuiScreenReaderOnly>
      <span>{NO_VALUE_LABEL}</span>
    </EuiScreenReaderOnly>
  </EuiText>
);

/**
 * Visible placeholder for an unknown alert count, the same N/A as a metric without a value. A count
 * is unknown when the counts failed or are unusable, or when they are incomplete and leave the
 * entity out; unlike 0, it does not mean the entity has no alerts.
 */
export const UNKNOWN_ALERT_COUNT_PLACEHOLDER = METRIC_NOT_AVAILABLE_LABEL;

/** Visible N/A for a metric cell without a value. */
export const MetricNotAvailable = () => (
  <EuiText color="subdued" size="s">
    {METRIC_NOT_AVAILABLE_LABEL}
  </EuiText>
);

/**
 * An entity's active alert count as a badge, red with alerts and green without, or the unknown
 * placeholder when the count could not be read.
 */
export const AlertCountCell = ({ value }: { value: ESQLValue | undefined }) =>
  typeof value === 'number' ? (
    <EuiBadge
      color={value > 0 ? 'danger' : 'success'}
      data-test-subj="entityInventoryAlertCountBadge"
    >
      {getActiveAlertsBadgeLabel(value)}
    </EuiBadge>
  ) : (
    <EuiText color="subdued" size="s">
      <span aria-hidden={true}>{UNKNOWN_ALERT_COUNT_PLACEHOLDER}</span>
      <EuiScreenReaderOnly>
        <span>{ALERT_COUNT_UNKNOWN_LABEL}</span>
      </EuiScreenReaderOnly>
    </EuiText>
  );

interface CellRendererProps {
  value: ESQLValue | undefined;
  dateFormat: string;
  unit?: DynamicMetricUnit;
  /** The metric column's series for the row's entity; `undefined` when none has arrived. */
  series?: readonly MetricSeriesPoint[];
  /** True while the series of the visible rows are requested. */
  isSeriesLoading?: boolean;
}

const TextCell = ({ value }: CellRendererProps) => {
  const text = formatCellValue(value);
  return text === null ? <EmptyCellValue /> : <>{text}</>;
};

const DateCell = ({ value, dateFormat }: CellRendererProps) =>
  typeof value === 'string' ? (
    <>{moment(value).format(dateFormat)}</>
  ) : (
    <TextCell value={value} dateFormat={dateFormat} />
  );

/** A fixed width keeps every sparkline the same size, whatever the width of the column. */
const SPARKLINE_WIDTH = 64;

const MetricCell = ({ value, unit, series, isSeriesLoading = false }: CellRendererProps) => {
  const text = formatMetricValue(value, unit);
  if (text === null) {
    return <MetricNotAvailable />;
  }
  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap={false}>
      <EuiFlexItem grow={false} className="eui-textTruncate">
        {text}
      </EuiFlexItem>
      {/* Decorative: the value beside it is what screen readers announce. */}
      <EuiFlexItem
        grow={false}
        aria-hidden={true}
        css={css({ width: SPARKLINE_WIDTH })}
        data-test-subj="entityInventoryMetricSparkline"
      >
        <MetricSparkline series={series} isLoading={isSeriesLoading} />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/** The renderer of each column kind; a kind without an entry renders as text. */
const CELL_RENDERER_BY_KIND: Readonly<
  Partial<Record<OutputColumnKind, React.FC<CellRendererProps>>>
> = {
  last_seen: DateCell,
  metric: MetricCell,
};

export interface EntityCellProps extends CellRendererProps {
  kind: OutputColumnKind | undefined;
}

/** A cell rendered by its column's kind, or the placeholder when empty. */
export const EntityCell = ({
  value,
  kind,
  dateFormat,
  unit,
  series,
  isSeriesLoading,
}: EntityCellProps): React.ReactElement => {
  const Renderer = (kind && CELL_RENDERER_BY_KIND[kind]) ?? TextCell;
  return (
    <Renderer
      value={value}
      dateFormat={dateFormat}
      unit={unit}
      series={series}
      isSeriesLoading={isSeriesLoading}
    />
  );
};
