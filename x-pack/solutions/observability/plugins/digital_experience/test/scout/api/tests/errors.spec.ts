/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type {
  ApplicationErrorsResponse,
  JsErrorOccurrenceResponse,
} from '../../../../common/types/errors';
import { EXPECTED_JS_ERROR_FINGERPRINTS } from '../../../../common/js_error_fingerprint.test_helpers';
import {
  EXPECTED_BUG_GROUPS,
  JS_ERROR_APP,
  JS_ERROR_CASES_APP,
  JS_ERROR_MIXED_APP,
  JS_ERROR_TIME_RANGE,
} from '../../common/fixtures/js_error_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const {
  COMMON_HEADERS,
  DIGITAL_EXPERIENCE_ONLY_ROLE,
  OTEL_APPS,
  ERRORS_HISTOGRAM_RANGE,
  OTEL_SHOP_ERRORS,
  errorHistogram,
  STAGING_ENVIRONMENT,
  applicationTabPath,
} = testData;

/** The Errors tab's route over another time range than `TIME_RANGE`. */
const jsErrorsPath = (
  serviceName: string,
  start: string,
  end: string,
  fingerprint?: string
): string => {
  const group = fingerprint ? `/${encodeURIComponent(fingerprint)}` : '';
  return `internal/digital_experience/applications/${encodeURIComponent(serviceName)}/errors${group}?${new URLSearchParams({ start, end })}`;
};

apiTest.describe('Digital Experience errors API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  apiTest.beforeAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  apiTest('returns the error groups of the application', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

    const response = await apiClient.get(applicationTabPath(OTEL_APPS.shop, 'errors'), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(200);
    const { serviceName, errors, hasMoreErrors, environments, histogramRange } =
      response.body as ApplicationErrorsResponse;
    expect(serviceName).toBe(OTEL_APPS.shop);
    expect(errors).toStrictEqual(OTEL_SHOP_ERRORS);
    expect(hasMoreErrors).toBe(false);
    expect(environments).toStrictEqual(['production']);
    expect(histogramRange).toStrictEqual(ERRORS_HISTOGRAM_RANGE);
  });

  apiTest(
    'returns no errors for an application without data, or another environment',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const headers = { ...COMMON_HEADERS, ...cookieHeader };

      const missing = await apiClient.get(applicationTabPath('no-such-application', 'errors'), {
        headers,
        responseType: 'json',
      });
      expect(missing).toHaveStatusCode(200);
      expect(missing.body).toStrictEqual({
        serviceName: 'no-such-application',
        errors: [],
        hasMoreErrors: false,
        environments: [],
        histogramRange: ERRORS_HISTOGRAM_RANGE,
      });

      const staging = await apiClient.get(
        applicationTabPath(OTEL_APPS.shop, 'errors', STAGING_ENVIRONMENT),
        { headers, responseType: 'json' }
      );
      expect(staging).toHaveStatusCode(200);
      // The picker still lists the application's environments.
      expect(staging.body).toStrictEqual({
        serviceName: OTEL_APPS.shop,
        errors: [],
        hasMoreErrors: false,
        environments: ['production'],
        histogramRange: ERRORS_HISTOGRAM_RANGE,
      });
    }
  );

  apiTest(
    'lists an environment with browser data but no errors',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(applicationTabPath(OTEL_APPS.docs, 'errors'), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({
        serviceName: OTEL_APPS.docs,
        errors: [],
        hasMoreErrors: false,
        environments: [STAGING_ENVIRONMENT],
        histogramRange: ERRORS_HISTOGRAM_RANGE,
      });
    }
  );

  apiTest(
    'groups the missing and empty stack traces of a type and message together',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(applicationTabPath(OTEL_APPS.checkout, 'errors'), {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect((response.body as ApplicationErrorsResponse).errors).toStrictEqual([
        {
          // SHA-256 of `TypeError|x is undefined`: no frames, so the message is the group's.
          fingerprint: '238cecaebfb522f1cbd40fcafc357ed68bb6ca8dd0cd8bd86237ba3f36947c5c',
          type: 'TypeError',
          stacktrace: null,
          message: 'x is undefined',
          count: 3,
          lastSeen: '2021-01-18T12:23:00.000Z',
          // 12:21 and 12:22 are in the ninth bucket, 12:23 in the tenth
          histogram: errorHistogram({ 8: 2, 9: 1 }),
        },
      ]);
    }
  );

  apiTest(
    'groups one bug thrown from other builds and browsers, and falls back to the message',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(
        jsErrorsPath(JS_ERROR_APP, JS_ERROR_TIME_RANGE.rangeFrom, JS_ERROR_TIME_RANGE.rangeTo),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      // The four Chrome and Firefox errors of one bug, from two builds, are one group, whose example is the
      // latest error; the errors without a stack trace group by their message, numbers aside.
      expect((response.body as ApplicationErrorsResponse).errors).toStrictEqual(
        EXPECTED_BUG_GROUPS
      );
    }
  );

  apiTest(
    'counts distinct sessions, compares adjacent periods and loads details for one fingerprint',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const options = {
        headers: { ...COMMON_HEADERS, ...cookieHeader },
        responseType: 'json',
      } as const;
      const path = jsErrorsPath(
        JS_ERROR_APP,
        JS_ERROR_TIME_RANGE.rangeFrom,
        JS_ERROR_TIME_RANGE.rangeTo
      );
      const response = await apiClient.get(`${path}&includeImpact=true`, options);
      expect(response).toHaveStatusCode(200);
      const { summary, errors } = response.body as ApplicationErrorsResponse;
      expect(summary).toStrictEqual({
        current: { total: 8, groups: 4, sessions: 5, totalSessions: 6, pageViews: 2 },
        previous: { total: 2, groups: 2, sessions: 0, totalSessions: 1, pageViews: 1 },
        releases: [{ version: '1.1', firstSeen: '2021-02-10T12:02:00.000Z' }],
        histogram: errorHistogram({ 0: 3, 1: 2, 2: 3 }),
      });
      expect(errors[0]).toMatchObject({
        ...EXPECTED_BUG_GROUPS[0],
        sessions: 3,
        previousCount: 1,
        firstSeen: JS_ERROR_TIME_RANGE.rangeFrom,
      });
      expect(errors[1]).toMatchObject({ ...EXPECTED_BUG_GROUPS[1], sessions: 2, previousCount: 0 });

      const detailsPath = jsErrorsPath(
        JS_ERROR_APP,
        JS_ERROR_TIME_RANGE.rangeFrom,
        JS_ERROR_TIME_RANGE.rangeTo,
        EXPECTED_JS_ERROR_FINGERPRINTS.chromeBuildA
      );
      const details = await apiClient.get(detailsPath, options);
      expect(details).toHaveStatusCode(200);
      expect(details.body).toStrictEqual({
        traffic: {
          pageViews: 2,
          browsers: [
            { name: 'Chrome', pageViews: 1 },
            { name: 'Firefox', pageViews: 1 },
          ],
          versions: [
            { name: '1.0', count: 2, pageViews: 1, firstSeen: JS_ERROR_TIME_RANGE.rangeFrom },
            { name: '1.1', count: 2, pageViews: 1, firstSeen: '2021-02-10T12:02:00.000Z' },
          ],
        },
        browsers: [
          { name: 'Chrome', count: 2 },
          { name: 'Firefox', count: 2 },
        ],
        sampleSessions: [
          {
            sessionId: 'session-3',
            browser: 'Firefox',
            lastSeen: '2021-02-10T12:04:00.000Z',
            count: 1,
          },
          {
            sessionId: 'session-1',
            browser: 'Chrome',
            lastSeen: '2021-02-10T12:02:00.000Z',
            count: 2,
          },
          {
            sessionId: 'session-2',
            browser: 'Firefox',
            lastSeen: '2021-02-10T12:01:00.000Z',
            count: 1,
          },
        ],
      });
      const otherEnvironment = await apiClient.get(`${detailsPath}&environment=staging`, options);
      expect(otherEnvironment).toHaveStatusCode(200);
      expect(otherEnvironment.body).toStrictEqual({ browsers: [], sampleSessions: [] });
    }
  );

  apiTest(
    'walks a group in both directions and scopes its activity to the selected session',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const endpoint = `internal/digital_experience/applications/${JS_ERROR_APP}/errors/${EXPECTED_JS_ERROR_FINGERPRINTS.chromeBuildA}/occurrence`;
      const load = async (direction: string, cursor?: string) => {
        const query = new URLSearchParams({
          direction,
          start: JS_ERROR_TIME_RANGE.rangeFrom,
          end: JS_ERROR_TIME_RANGE.rangeTo,
        });
        if (cursor) query.set('cursor', cursor);
        const result = await apiClient.get(`${endpoint}?${query}`, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(result).toHaveStatusCode(200);
        return result.body as JsErrorOccurrenceResponse;
      };
      const latest = await load('latest');
      expect(latest.occurrence).toMatchObject({
        sessionId: 'session-3',
        version: '1.1',
        hasPrevious: true,
        hasNext: false,
      });
      expect(latest.breadcrumbs.map(({ label }) => label)).toStrictEqual(['/checkout', '<button>']);
      const prior = await load('previous', latest.occurrence?.cursor);
      expect(prior.occurrence).toMatchObject({
        sessionId: 'session-1',
        hasPrevious: true,
        hasNext: true,
      });
      expect((await load('next', prior.occurrence?.cursor)).occurrence).toStrictEqual(
        latest.occurrence
      );
      expect((await load('first')).occurrence).toMatchObject({
        version: '1.0',
        hasPrevious: false,
        hasNext: true,
      });
    }
  );

  apiTest(
    'groups a stored key with computed keys for stale, empty and missing fingerprints',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      const response = await apiClient.get(
        jsErrorsPath(
          JS_ERROR_MIXED_APP,
          JS_ERROR_TIME_RANGE.rangeFrom,
          JS_ERROR_TIME_RANGE.rangeTo
        ),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      expect((response.body as ApplicationErrorsResponse).errors).toMatchObject([
        {
          fingerprint: EXPECTED_JS_ERROR_FINGERPRINTS.chromeBuildA,
          count: 4,
          lastSeen: '2021-02-10T12:03:00.000Z',
          histogram: errorHistogram({ 0: 3, 1: 1 }),
        },
      ]);
    }
  );

  apiTest(
    'gives every error the fingerprint of the rules, as Elasticsearch computes it',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const path = jsErrorsPath(
        JS_ERROR_CASES_APP,
        JS_ERROR_TIME_RANGE.rangeFrom,
        JS_ERROR_TIME_RANGE.rangeTo
      );
      const expectedCounts = new Map<string, number>();
      for (const fingerprint of Object.values(EXPECTED_JS_ERROR_FINGERPRINTS)) {
        expectedCounts.set(fingerprint, (expectedCounts.get(fingerprint) ?? 0) + 1);
      }
      for (const endpoint of [path, `${path}&includeImpact=true`]) {
        const response = await apiClient.get(endpoint, {
          headers: { ...COMMON_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
        const counts = new Map(
          (response.body as ApplicationErrorsResponse).errors.map(({ fingerprint, count }) => [
            fingerprint,
            count,
          ])
        );
        expect(counts).toStrictEqual(expectedCounts);
      }
    }
  );

  apiTest('returns 403 without the APM privilege', async ({ apiClient, samlAuth }) => {
    const { cookieHeader } = await samlAuth.asInteractiveUser(DIGITAL_EXPERIENCE_ONLY_ROLE);

    const response = await apiClient.get(applicationTabPath(OTEL_APPS.shop, 'errors'), {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
      responseType: 'json',
    });

    expect(response).toHaveStatusCode(403);
  });
});
