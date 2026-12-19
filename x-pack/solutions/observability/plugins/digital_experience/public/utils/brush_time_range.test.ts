/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { onBrushTimeRange, onLensBrushTimeRange } from './brush_time_range';

describe('onBrushTimeRange', () => {
  it('selects the dragged range as ISO dates', () => {
    const onTimeRangeSelect = jest.fn();

    onBrushTimeRange(onTimeRangeSelect)({
      x: [Date.UTC(2021, 0, 18, 12), Date.UTC(2021, 0, 18, 12, 30)],
    });

    expect(onTimeRangeSelect).toHaveBeenCalledWith({
      rangeFrom: '2021-01-18T12:00:00.000Z',
      rangeTo: '2021-01-18T12:30:00.000Z',
    });
  });

  it('ignores a brush without a time range', () => {
    const onTimeRangeSelect = jest.fn();

    onBrushTimeRange(onTimeRangeSelect)({ y: [] });

    expect(onTimeRangeSelect).not.toHaveBeenCalled();
  });
});

describe('onLensBrushTimeRange', () => {
  const brush = (range: number[], preventDefault = jest.fn()) =>
    ({ range, preventDefault }) as unknown as Parameters<
      ReturnType<typeof onLensBrushTimeRange>
    >[0];

  it('selects the dragged range as ISO dates, and keeps Lens from moving the global timefilter', () => {
    const onTimeRangeSelect = jest.fn();
    const preventDefault = jest.fn();

    onLensBrushTimeRange(onTimeRangeSelect)(
      brush([Date.UTC(2021, 0, 18, 12), Date.UTC(2021, 0, 18, 12, 30)], preventDefault)
    );

    expect(onTimeRangeSelect).toHaveBeenCalledWith({
      rangeFrom: '2021-01-18T12:00:00.000Z',
      rangeTo: '2021-01-18T12:30:00.000Z',
    });
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('ignores a brush without a range, leaving the default to Lens', () => {
    const onTimeRangeSelect = jest.fn();
    const preventDefault = jest.fn();

    onLensBrushTimeRange(onTimeRangeSelect)(brush([], preventDefault));

    expect(onTimeRangeSelect).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
