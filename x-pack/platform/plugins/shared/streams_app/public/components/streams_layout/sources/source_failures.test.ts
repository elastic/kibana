/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EMPTY_SOURCE_REQUESTS } from '../../../services/unit_stats_client/map_stats_response';
import type { FailureRateView, SourceFailedView } from '../../../services/unit_stats_client/types';
import {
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
  it('flags authentication, authorization and throttled failures only', () => {
    const serverErrors = { statusCode: 500, ...requests(0.05, 5) };
    const onlyServerErrors = failedWith({ total: requests(0.05, 5), breakdown: [serverErrors] });
    const withRefused = failedWith({
      total: requests(0.1, 10),
      authentication: requests(0.05, 5),
      breakdown: [{ statusCode: 401, ...requests(0.05, 5) }, serverErrors],
    });

    expect(hasSourceFailures(onlyServerErrors)).toBe(true);
    expect(shouldFlagSourceFailures(onlyServerErrors)).toBe(false);
    expect(shouldFlagSourceFailures(withRefused)).toBe(true);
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
