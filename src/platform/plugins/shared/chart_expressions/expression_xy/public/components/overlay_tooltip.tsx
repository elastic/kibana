/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import {
  TooltipContainer,
  TooltipDivider,
  TooltipHeader,
  TooltipTable,
  TooltipTableBody,
  TooltipTableCell,
  TooltipTableRow,
  type CustomSeriesTooltipProps,
  type XYChartSeriesIdentifier,
} from '@elastic/charts';
import type { XYOverlay, XYOverlayDatum } from '../../common';

type OverlayPointTooltipProps = CustomSeriesTooltipProps<
  XYOverlayDatum,
  XYChartSeriesIdentifier
> & {
  overlay: XYOverlay;
};

/**
 * The rows the overlay describes its point with, or nothing when it fails. Charts renders the tooltip
 * inside the chart, so an error thrown here would replace the whole chart with an error message.
 */
const getTooltipRows = ({ overlay, hoveredValue }: OverlayPointTooltipProps) => {
  try {
    return (
      overlay.getPointTooltip?.({
        datum: hoveredValue.datum ?? {},
        formattedValue: hoveredValue.formattedValue,
      }) ?? []
    );
  } catch {
    return undefined;
  }
};

/** The tooltip of an overlay point, shown by charts in place of the chart tooltip while it is hovered. */
export const OverlayPointTooltip = (props: OverlayPointTooltipProps) => {
  const { overlay } = props;
  const rows = getTooltipRows(props);

  if (!rows) {
    return null;
  }

  return (
    <TooltipContainer>
      <TooltipHeader>{overlay.title}</TooltipHeader>
      <TooltipDivider />
      <TooltipTable gridTemplateColumns="auto auto">
        <TooltipTableBody>
          {rows.map(({ label, value }, index) => (
            <TooltipTableRow key={index}>
              <TooltipTableCell truncate>{label}</TooltipTableCell>
              <TooltipTableCell truncate style={{ textAlign: 'right' }}>
                {value}
              </TooltipTableCell>
            </TooltipTableRow>
          ))}
        </TooltipTableBody>
      </TooltipTable>
    </TooltipContainer>
  );
};
