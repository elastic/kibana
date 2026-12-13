/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationErrorsResponse } from '../../../../common/types/errors';
import { BROWSER_STACKS } from '../../../../common/js_error_fingerprint.real_stacks.test_helpers';
import {
  EXPECTED_JS_ERROR_FINGERPRINTS,
  JS_ERROR_CASES,
  jsErrorFingerprintOf,
} from '../../../../common/js_error_fingerprint.test_helpers';
import { jsErrorPipeline } from '../../../../server/services/js_error_pipeline';
import {
  EXPECTED_BUG_GROUPS,
  JS_ERROR_APP,
  JS_ERROR_CASES_APP,
  JS_ERROR_TIME_RANGE,
  jsErrorDocument,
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
const jsErrorsPath = (serviceName: string, start: string, end: string): string =>
  `internal/digital_experience/applications/${encodeURIComponent(serviceName)}/errors?${new URLSearchParams({ start, end })}`;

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
    'gives every error the fingerprint of the rules, as Elasticsearch computes it',
    async ({ apiClient, samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');

      const response = await apiClient.get(
        jsErrorsPath(
          JS_ERROR_CASES_APP,
          JS_ERROR_TIME_RANGE.rangeFrom,
          JS_ERROR_TIME_RANGE.rangeTo
        ),
        { headers: { ...COMMON_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(200);
      const expectedCounts = new Map<string, number>();
      for (const fingerprint of Object.values(EXPECTED_JS_ERROR_FINGERPRINTS)) {
        expectedCounts.set(fingerprint, (expectedCounts.get(fingerprint) ?? 0) + 1);
      }
      const counts = new Map(
        (response.body as ApplicationErrorsResponse).errors.map(({ fingerprint, count }) => [
          fingerprint,
          count,
        ])
      );
      expect(counts).toStrictEqual(expectedCounts);
    }
  );

  apiTest(
    'fingerprints only browser exceptions at ingest and preserves the raw fields',
    async ({ esClient }) => {
      const examples = [
        ...Object.values(JS_ERROR_CASES),
        { type: 'Error', message: 'message '.repeat(128) },
        { type: 'Error', stacktrace: '    at fn (a.js:1:1)\n'.padEnd(4096) },
        ...Object.values(BROWSER_STACKS).flatMap((builds) =>
          Object.values(builds).map((stacktrace) => ({ type: 'TypeError', stacktrace }))
        ),
      ];
      const inputs = examples.map((error, index) =>
        jsErrorDocument(JS_ERROR_CASES_APP, error, index)
      );
      const sample = inputs[0];
      const unchanged = [
        { ...sample, event_name: 'browser.navigation' },
        { ...sample, resource: { attributes: { 'telemetry.sdk.language': 'java' } } },
        { ...sample, attributes: { 'exception.stacktrace': ['invalid'] } },
        {
          ...sample,
          attributes: { 'exception.stacktrace': '    at fn (a.js:1:1)\n'.padEnd(4097) },
        },
        { ...sample, attributes: { 'exception.message': 'message '.repeat(128) + 'x' } },
        { ...sample, dx_work: 'existing' },
      ];
      const { docs } = await esClient.ingest.simulate({
        pipeline: jsErrorPipeline,
        docs: [...inputs, ...unchanged].map((_source) => ({ _source })),
      });
      expect(docs.map(({ doc }) => doc?._source)).toStrictEqual([
        ...inputs.map((input, index) => ({
          ...input,
          attributes: {
            ...input.attributes,
            'browser.error.fingerprint': jsErrorFingerprintOf(examples[index]),
            'browser.error.fingerprint_version': 1,
          },
        })),
        ...unchanged,
      ]);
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
