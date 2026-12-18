/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMPTY_SOURCE_REQUESTS } from '../../../services/unit_stats_client/map_stats_response';
import type { FailureRateView, SourceFailedView } from '../../../services/unit_stats_client/types';
import {
  getSourceAuthFailure,
  getSourceFailureClasses,
  hasSourceAuthFailures,
  hasSourceFailures,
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

describe('hasSourceAuthFailures', () => {
  it('counts authentication and authorization failures, and no other failure', () => {
    const throttled = failedWith({
      total: requests(0.2, 10),
      throttled: requests(0.2, 10),
      breakdown: [{ statusCode: 429, ...requests(0.2, 10) }],
    });
    const serverErrors = failedWith({
      total: requests(0.05, 5),
      breakdown: [{ statusCode: 500, ...requests(0.05, 5) }],
    });
    const refused = failedWith({ total: requests(0.05, 5), authentication: requests(0.05, 5) });
    const forbidden = failedWith({ total: requests(0.05, 5), authorization: requests(0.05, 5) });

    expect(hasSourceFailures(throttled)).toBe(true);
    expect(hasSourceAuthFailures(throttled)).toBe(false);
    expect(hasSourceAuthFailures(serverErrors)).toBe(false);
    expect(hasSourceAuthFailures(refused)).toBe(true);
    expect(hasSourceAuthFailures(forbidden)).toBe(true);
  });
});

describe('getSourceAuthFailure', () => {
  it('adds authentication and authorization into one share of all requests', () => {
    const failed = failedWith({
      authentication: requests(0.5, 2),
      authorization: requests(0.25, 1),
      throttled: requests(1, 4),
    });

    expect(getSourceAuthFailure(failed)).toEqual({ rate: 0.75, unit: '{request}', percentage: 3 });
  });

  it('reads 100 when the two shares add up to all requests', () => {
    const failed = failedWith({
      total: requests(0.39, 100),
      authentication: requests(0.26, 66.66666666666666),
      authorization: requests(0.13, 33.33333333333333),
    });

    expect(getSourceAuthFailure(failed).percentage).toBe(100);
  });

  it('has no rate and no share when neither class has one', () => {
    expect(getSourceAuthFailure(EMPTY_SOURCE_REQUESTS.failed)).toMatchObject({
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

    expect(classes.map(({ key }) => key)).toEqual(['Authentication', 'Authorization', 'Throttled']);
    expect(classes[0].cause).toBe('Credentials refused. Check the API key used by the sender.');
    expect(classes[1].cause).toBe(
      "The API key isn't allowed to send to this source. Use a key generated for this source."
    );
    expect(classes[2].cause).toBe('Requests are being throttled. The sender should retry later.');
  });
});
