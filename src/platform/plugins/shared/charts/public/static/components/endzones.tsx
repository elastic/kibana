/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FC } from 'react';
import React from 'react';
import type { unitOfTime } from 'moment';
import moment from 'moment-timezone';

import type {
  TooltipValue,
  RectAnnotationDatum,
  RectAnnotationStyle,
  AnnotationTooltipFormatter,
} from '@elastic/charts';
import { RectAnnotation } from '@elastic/charts';
import { i18n } from '@kbn/i18n';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiSpacer, useEuiTheme } from '@elastic/eui';
import { euiLightVars as lightEuiTheme, euiDarkVars as darkEuiTheme } from '@kbn/ui-theme';
import { css } from '@emotion/react';

interface EndzonesProps {
  isDarkMode: boolean;
  domainStart: number;
  domainEnd: number;
  interval: number;
  domainMin: number;
  domainMax: number;
  /** Real start of the last bucket for `isFullBin` shading; defaults to `domainMax`. */
  lastBucketStart?: number;
  /** Calendar/DST-aware end of the last bucket; defaults to `domainMax + interval`. */
  lastBucketEnd?: number;
  hideTooltips?: boolean;
  /**
   * used to toggle full bin endzones for multiple non-stacked bars
   */
  isFullBin?: boolean;
}

export const Endzones: FC<EndzonesProps> = ({
  isDarkMode,
  domainStart,
  domainEnd,
  interval,
  domainMin,
  domainMax,
  lastBucketStart,
  lastBucketEnd,
  hideTooltips = true,
  isFullBin = false,
}) => {
  const rectAnnotationStyle: Partial<RectAnnotationStyle> = {
    stroke: isDarkMode ? darkEuiTheme.euiColorLightShade : lightEuiTheme.euiColorDarkShade,
    strokeWidth: 0,
    opacity: isDarkMode ? 0.6 : 0.2,
    fill: isDarkMode ? darkEuiTheme.euiColorLightShade : lightEuiTheme.euiColorDarkShade,
  };

  const rectAnnotations: RectAnnotationDatum[] = [];

  if (domainStart > domainMin) {
    rectAnnotations.push({
      coordinates: {
        x1: isFullBin ? domainMin : domainStart,
      },
    });
  }

  const rightBound = lastBucketEnd ?? domainMax + interval;
  if (domainEnd < rightBound) {
    rectAnnotations.push({
      coordinates: {
        x0: isFullBin ? (lastBucketStart ?? domainMax) : domainEnd,
      },
    });
  }

  return (
    <RectAnnotation
      id="__endzones__"
      hideTooltips={hideTooltips}
      customTooltipDetails={Prompt}
      zIndex={2}
      dataValues={rectAnnotations}
      style={rectAnnotationStyle}
    />
  );
};

const findIntervalFromDuration = (
  dateValue: number,
  esValue: number,
  esUnit: unitOfTime.Base,
  timeZone: string
) => {
  const date = moment.tz(dateValue, timeZone);
  const startOfDate = moment.tz(date, timeZone).startOf(esUnit);
  const endOfDate = moment.tz(date, timeZone).startOf(esUnit).add(esValue, esUnit);
  return endOfDate.valueOf() - startOfDate.valueOf();
};

const getIntervalInMs = (
  value: number,
  esValue: number,
  esUnit: unitOfTime.Base,
  timeZone: string
): number => {
  switch (esUnit) {
    case 's':
      return 1000 * esValue;
    case 'ms':
      return 1 * esValue;
    default:
      return findIntervalFromDuration(value, esValue, esUnit, timeZone);
  }
};

/**
 * Returns the adjusted interval based on the data
 *
 * @param xValues sorted and unquie x values
 * @param esValue
 * @param esUnit
 * @param timeZone
 */
export const getAdjustedInterval = (
  xValues: readonly number[],
  esValue: number,
  esUnit: unitOfTime.Base,
  timeZone: string
): number => {
  const newInterval = xValues.reduce((minInterval, currentXvalue, index) => {
    let currentDiff = minInterval;

    if (index > 0) {
      currentDiff = Math.abs(xValues[index - 1] - currentXvalue);
    }

    const singleUnitInterval = getIntervalInMs(currentXvalue, esValue, esUnit, timeZone);
    return Math.min(minInterval, singleUnitInterval, currentDiff);
  }, Number.MAX_SAFE_INTEGER);

  return newInterval > 0 ? newInterval : moment.duration(esValue, esUnit).asMilliseconds();
};

const partialDataText = i18n.translate('charts.partialData.bucketTooltipText', {
  defaultMessage:
    'The selected time range does not include this entire bucket. It might contain partial data.',
});

const Prompt: AnnotationTooltipFormatter = () => {
  const { euiTheme } = useEuiTheme();
  const headerPartialCss = css`
    font-weight: ${euiTheme.font.weight.regular};
    min-width: ${euiTheme.base * 12};
  `;

  return (
    <EuiFlexGroup alignItems="center" responsive={false} gutterSize="xs" css={headerPartialCss}>
      <EuiFlexItem grow={false}>
        <EuiIcon type="info" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>{partialDataText}</EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const renderEndzoneTooltip =
  (
    xInterval?: number,
    domainStart?: number,
    domainEnd?: number,
    formatter?: (v: any) => string,
    renderValue = true
  ) =>
  (headerData: TooltipValue): JSX.Element | string => {
    const headerDataValue = headerData.value;
    const formattedValue = formatter ? formatter(headerDataValue) : headerDataValue;

    if (
      (domainStart !== undefined && domainStart > headerDataValue) ||
      (domainEnd !== undefined &&
        xInterval !== undefined &&
        domainEnd - xInterval < headerDataValue)
    ) {
      return (
        <>
          <Prompt />
          {renderValue && (
            <>
              <EuiSpacer size="xs" />
              <p>{formattedValue}</p>
            </>
          )}
        </>
      );
    }

    // @ts-expect-error upgrade typescript v5.9.3
    return renderValue ? formattedValue : null;
  };
