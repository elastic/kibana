/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import { TimeCache } from './time_cache';
jest.mock('../services');

describe(`TimeCache`, () => {
  const createTimefilter = (min: number, max: number) => {
    const { timefilter } = dataPluginMock.createStartContract().query.timefilter;
    const setTime = (newMin: number, newMax: number) => {
      jest
        .mocked(timefilter.calculateBounds)
        .mockReturnValue({ min: moment(newMin), max: moment(newMax) });
    };
    setTime(min, max);
    return { timefilter, setTime };
  };

  class FauxTime {
    _time = 10000;
    _accessCount = 0;

    now() {
      this._accessCount++;
      return this._time;
    }

    increment(inc: number) {
      this._time += inc;
    }
  }

  it(`sequence`, async () => {
    const { timefilter, setTime } = createTimefilter(10000, 20000);
    const tc = new TimeCache(timefilter, 5000);
    const time = new FauxTime();
    tc._now = () => time.now();

    let timeAccess = 0;
    let filterAccess = 0;

    // first call - gets bounds
    expect(tc.getTimeBounds()).toEqual({ min: 10000, max: 20000 });
    expect(time._accessCount).toBe(++timeAccess);
    expect(timefilter.calculateBounds).toHaveBeenCalledTimes(++filterAccess);

    // short diff, same result
    time.increment(10);
    setTime(10010, 20010);
    expect(tc.getTimeBounds()).toEqual({ min: 10000, max: 20000 });
    expect(time._accessCount).toBe(++timeAccess);
    expect(timefilter.calculateBounds).toHaveBeenCalledTimes(filterAccess);

    // longer diff, gets bounds but returns original
    time.increment(200);
    setTime(10210, 20210);
    expect(tc.getTimeBounds()).toEqual({ min: 10000, max: 20000 });
    expect(time._accessCount).toBe(++timeAccess);
    expect(timefilter.calculateBounds).toHaveBeenCalledTimes(++filterAccess);

    // long diff, new result
    time.increment(10000);
    setTime(20220, 30220);
    expect(tc.getTimeBounds()).toEqual({ min: 20220, max: 30220 });
    expect(time._accessCount).toBe(++timeAccess);
    expect(timefilter.calculateBounds).toHaveBeenCalledTimes(++filterAccess);
  });

  it('falls back to timefilter.getTime when time range is undefined', () => {
    const { timefilter } = createTimefilter(10, 20);
    jest.mocked(timefilter.getTime).mockReturnValue({ from: 'now-15m', to: 'now' });

    const tc = new TimeCache(timefilter, 0);
    tc.setTimeRange(undefined);

    expect(tc.getTimeBounds()).toEqual({ min: 10, max: 20 });
    expect(timefilter.getTime).toHaveBeenCalled();
  });
});
