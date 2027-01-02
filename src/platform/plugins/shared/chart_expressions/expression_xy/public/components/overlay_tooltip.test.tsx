/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { TooltipValue, XYChartSeriesIdentifier } from '@elastic/charts';
import type { XYOverlay, XYOverlayDatum } from '../../common';
import { OverlayPointTooltip } from './overlay_tooltip';

const datum = { y: 25, trace_id: 'abc123' };

const makeOverlay = (getPointTooltip: XYOverlay['getPointTooltip']): XYOverlay => ({
  type: 'points',
  id: 'some.provider',
  layerId: 'layer-1',
  title: 'Points',
  data: [datum],
  xAccessor: 'x',
  yAccessor: 'y',
  clickable: true,
  getPointTooltip,
});

const hoveredValue = {
  label: 'Points',
  value: 25,
  formattedValue: '25.0B',
  color: 'rgb(246, 114, 106)',
  isHighlighted: true,
  isVisible: true,
  datum,
  seriesIdentifier: { key: 'points', specId: 'points' },
} as unknown as TooltipValue<XYOverlayDatum, XYChartSeriesIdentifier>;

const renderTooltip = (overlay: XYOverlay) =>
  render(
    <OverlayPointTooltip overlay={overlay} header={null} values={[]} hoveredValue={hoveredValue} />
  );

describe('OverlayPointTooltip', () => {
  it('draws the rows the overlay describes, under the overlay title', () => {
    renderTooltip(makeOverlay(() => [{ label: 'traceId', value: 'abc123' }]));

    expect(screen.getByText('Points')).toBeInTheDocument();
    expect(screen.getByRole('row')).toHaveTextContent('traceIdabc123');
  });

  it('describes the point charts hands it', () => {
    const getPointTooltip = jest.fn().mockReturnValue([]);
    renderTooltip(makeOverlay(getPointTooltip));

    expect(getPointTooltip).toHaveBeenCalledWith({ datum, formattedValue: '25.0B' });
  });

  it('draws no tooltip when the overlay throws', () => {
    const overlay = makeOverlay(() => {
      throw new Error('the provider is broken');
    });

    expect(() => renderTooltip(overlay)).not.toThrow();

    expect(screen.queryByText('Points')).not.toBeInTheDocument();
  });
});
