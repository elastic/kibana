/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMPTY_SOURCE_REQUESTS } from '../../../services/unit_stats_client/map_stats_response';
import type { FailureRateView, SourceFailedView } from '../../../services/unit_stats_client/types';
import {
  getOtherFailures,
  getSourceFailureClasses,
  hasSourceFailures,
  shouldFlagSourceFailures,
} from './source_failures';

const requests = (rate: number, percentage: number): FailureRateView => ({
  rate,
  unit: '{request}',
  percentage,
});

const failedWith = (failed: Partial<SourceFailedView>): SourceFailedView => ({
  ...EMPTY_SOURCE_REQUESTS.failed,
  authentication: requests(0, 0),
  authorization: requests(0, 0),
  throttled: requests(0, 0),
  ...failed,
});

describe('shouldFlagSourceFailures', () => {
  it('flags any failure except clients that closed the connection (499), which still count as failures', () => {
    const closed = { statusCode: 499, ...requests(0.05, 5) };
    const disconnects = failedWith({ total: requests(0.05, 5), breakdown: [closed] });
    const withServerErrors = failedWith({
      total: requests(0.1, 10),
      breakdown: [closed, { statusCode: 500, ...requests(0.05, 5) }],
    });

    expect(hasSourceFailures(disconnects)).toBe(true);
    expect(shouldFlagSourceFailures(disconnects)).toBe(false);
    expect(shouldFlagSourceFailures(withServerErrors)).toBe(true);
  });
});

describe('getOtherFailures', () => {
  it('is what failed outside the classes, with the statuses of no class', () => {
    const failed = failedWith({
      total: requests(0.3, 15),
      throttled: requests(0.2, 10),
      breakdown: [
        { statusCode: 429, ...requests(0.2, 10) },
        { statusCode: 400, ...requests(0.06, 3) },
        { statusCode: 413, ...requests(0.04, 2) },
      ],
    });

    const other = getOtherFailures(failed);

    expect(other.rate).toBeCloseTo(0.1);
    expect(other.percentage).toBeCloseTo(5);
    expect(other.statusCodes).toEqual([400, 413]);
  });

  it('is exactly 0 when the classes are all of the failures, whatever the rounding', () => {
    const failed = failedWith({
      total: requests(1, 100),
      authentication: requests(0.7, 70),
      authorization: requests(0.2, 20),
      throttled: requests(0.1, 10),
    });

    expect(getOtherFailures(failed)).toMatchObject({ rate: 0, percentage: 0, statusCodes: [] });
  });

  it('has no data when nothing is known', () => {
    expect(getOtherFailures(EMPTY_SOURCE_REQUESTS.failed)).toMatchObject({
      rate: null,
      percentage: null,
    });
  });
});

describe('getSourceFailureClasses', () => {
  it('lists the classes that have failures, in order, with the cause of each', () => {
    const failed = failedWith({
      total: requests(0.6, 60),
      authentication: requests(0.1, 10),
      authorization: requests(0.2, 20),
      throttled: requests(0.2, 20),
      breakdown: [{ statusCode: 500, ...requests(0.1, 10) }],
    });

    const classes = getSourceFailureClasses(failed);

    expect(classes.map(({ key }) => key)).toEqual([
      'Authentication',
      'Authorization',
      'Throttled',
      'Other',
    ]);
    expect(classes[0].cause).toBe('Credentials refused. Check the API key used by the sender.');
    expect(classes[1].cause).toBe(
      "The API key isn't allowed to send to this source. Use a key generated for this source."
    );
    expect(classes[2].cause).toBe('Requests are being throttled. The sender should retry later.');
    expect(classes[3].cause).toBe('Status 500');
  });

  it('names at most 3 other statuses, and says so when none is known', () => {
    const codes = [400, 413, 500, 503].map((statusCode) => ({
      statusCode,
      ...requests(0.1, 10),
    }));

    expect(
      getSourceFailureClasses(failedWith({ total: requests(0.4, 40), breakdown: codes }))[0].cause
    ).toBe('Status 400 · 413 · 500');
    expect(getSourceFailureClasses(failedWith({ total: requests(0.1, 10) }))[0].cause).toBe(
      'Requests failed for other reasons.'
    );
  });

  it('lists nothing when nothing failed', () => {
    expect(getSourceFailureClasses(failedWith({ total: requests(0, 0) }))).toEqual([]);
  });
});
