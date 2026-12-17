/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-oblt';
import { errorHistogram } from './constants';
import {
  EXPECTED_JS_ERROR_FINGERPRINTS,
  JS_ERROR_CASES,
  type JsErrorFields,
} from '../../../../common/js_error_fingerprint.test_helpers';

const INDEX = 'logs-generic.otel-default';

/** The application of the one bug thrown from several builds and browsers, below. */
export const JS_ERROR_APP = 'otel-bugs';

/** The application with an error of each of `JS_ERROR_CASES`. */
export const JS_ERROR_CASES_APP = 'otel-bug-cases';
export const JS_ERROR_MIXED_APP = 'otel-bug-mixed';

/** Apart from `TIME_RANGE`, which the other mock data fills, and the 30 days of the time zones. */
export const JS_ERROR_TIME_RANGE = {
  rangeFrom: '2021-02-10T12:00:00.000Z',
  rangeTo: '2021-02-10T13:00:00.000Z',
};

const minute = (index: number): string =>
  new Date(Date.parse(JS_ERROR_TIME_RANGE.rangeFrom) + index * 60_000).toISOString();

/**
 * The errors of `JS_ERROR_APP`, in the order they were thrown. One bug is thrown from two builds
 * (bundle hashes, columns and URLs apart) in Chrome and Firefox; another has no stack trace, and its
 * message has a number that varies; a third is another type.
 */
const BUG_ERRORS: readonly JsErrorFields[] = [
  JS_ERROR_CASES.chromeBuildA,
  JS_ERROR_CASES.chromeBuildB,
  JS_ERROR_CASES.firefoxBuildA,
  JS_ERROR_CASES.noStacktrace5,
  JS_ERROR_CASES.firefoxBuildB,
  JS_ERROR_CASES.noStacktrace7,
  JS_ERROR_CASES.chromeOtherType,
  JS_ERROR_CASES.chromeOtherCaller,
];

/** The groups of `JS_ERROR_APP` the Errors tab shows, most frequent first. */
export const EXPECTED_BUG_GROUPS = [
  {
    fingerprint: EXPECTED_JS_ERROR_FINGERPRINTS.chromeBuildA,
    type: 'TypeError',
    count: 4,
    // The latest error's: Firefox's frames, which carry no message line.
    stacktrace: JS_ERROR_CASES.firefoxBuildB.stacktrace,
    message: JS_ERROR_CASES.firefoxBuildB.message,
    lastSeen: minute(4),
    // Minutes 0, 1 and 2 are in the first 2.5 minutes, and minute 4 in the second
    histogram: errorHistogram({ 0: 3, 1: 1 }),
  },
  {
    fingerprint: EXPECTED_JS_ERROR_FINGERPRINTS.noStacktrace5,
    type: 'TypeError',
    count: 2,
    stacktrace: null,
    message: 'Request 7 timed out',
    lastSeen: minute(5),
    histogram: errorHistogram({ 1: 1, 2: 1 }),
  },
  {
    fingerprint: EXPECTED_JS_ERROR_FINGERPRINTS.chromeOtherCaller,
    type: 'TypeError',
    count: 1,
    stacktrace: JS_ERROR_CASES.chromeOtherCaller.stacktrace,
    message: JS_ERROR_CASES.chromeOtherCaller.message,
    lastSeen: minute(7),
    histogram: errorHistogram({ 2: 1 }),
  },
  {
    fingerprint: EXPECTED_JS_ERROR_FINGERPRINTS.chromeOtherType,
    type: 'RangeError',
    count: 1,
    stacktrace: JS_ERROR_CASES.chromeOtherType.stacktrace,
    message: JS_ERROR_CASES.chromeOtherType.message,
    lastSeen: minute(6),
    histogram: errorHistogram({ 2: 1 }),
  },
] as const;

export const jsErrorDocument = (serviceName: string, error: JsErrorFields, index: number) => ({
  '@timestamp': minute(index),
  event_name: 'exception',
  resource: {
    attributes: {
      'service.name': serviceName,
      'telemetry.sdk.language': 'webjs',
      'deployment.environment.name': 'production',
    },
  },
  attributes: {
    ...(error.type === undefined ? {} : { 'exception.type': error.type }),
    ...(error.message === undefined ? {} : { 'exception.message': error.message }),
    ...(error.stacktrace === undefined ? {} : { 'exception.stacktrace': error.stacktrace }),
  },
});

// The first event only has a stored key; the others require query-time grouping.
const mixedErrors = [
  {
    error: JS_ERROR_CASES.typeOnly,
    stored: {
      'browser.error.fingerprint': EXPECTED_JS_ERROR_FINGERPRINTS.chromeBuildA,
      'browser.error.fingerprint_version': 1,
    },
  },
  {
    error: JS_ERROR_CASES.chromeBuildA,
    stored: {
      'browser.error.fingerprint': EXPECTED_JS_ERROR_FINGERPRINTS.typeOnly,
      'browser.error.fingerprint_version': 0,
    },
  },
  {
    error: JS_ERROR_CASES.firefoxBuildA,
    stored: { 'browser.error.fingerprint': '', 'browser.error.fingerprint_version': 1 },
  },
  { error: JS_ERROR_CASES.chromeBuildB, stored: {} },
];

const documents = [
  ...mixedErrors.map(({ error, stored }, index) => {
    const document = jsErrorDocument(JS_ERROR_MIXED_APP, error, index);
    return {
      id: `dx-js-error-mixed-${index}`,
      document: { ...document, attributes: { ...document.attributes, ...stored } },
    };
  }),
  ...BUG_ERRORS.map((error, index) => {
    const document = jsErrorDocument(JS_ERROR_APP, error, index);
    // Session 1 spans builds and two different groups; the last error has no session.
    const session = ['1', '2', '1', '1', '3', '4', '5', ''][index];
    return {
      id: `dx-js-error-bug-${index}`,
      document: {
        ...document,
        resource: {
          attributes: {
            ...document.resource.attributes,
            'service.version': index < 2 ? '1.0' : '1.1',
          },
        },
        attributes: {
          ...document.attributes,
          'session.id': session && `session-${session}`,
          'browser.name': [1, 4].includes(index) ? 'Firefox' : 'Chrome',
        },
      },
    };
  }),
  ...[JS_ERROR_CASES.firefoxBuildB, JS_ERROR_CASES.emptyStacktrace].map((error, index) => ({
    id: `dx-js-error-previous-${index}`,
    document: jsErrorDocument(JS_ERROR_APP, error, index - 2),
  })),
  ...[-5, 1, 2].map((index) => {
    const document = jsErrorDocument(JS_ERROR_APP, {}, index);
    return {
      id: `dx-js-error-navigation-${index}`,
      document: {
        ...document,
        resource: {
          attributes: {
            ...document.resource.attributes,
            'service.version': index < 2 ? '1.0' : '1.1',
          },
        },
        event_name: 'browser.navigation',
        attributes: {
          'session.id': index === 2 ? 'session-3' : 'session-other',
          'browser.name': index === 2 ? 'Firefox' : 'Chrome',
          'url.full': 'https://shop.test/checkout?cart=123',
        },
      },
    };
  }),
  {
    id: 'dx-js-error-click',
    document: {
      ...jsErrorDocument(JS_ERROR_APP, {}, 3),
      event_name: 'browser.user_action.click',
      attributes: { 'session.id': 'session-3', 'browser.tag_name': 'button' },
    },
  },
  ...Object.values(JS_ERROR_CASES).map((error, index) => ({
    id: `dx-js-error-case-${index}`,
    document: jsErrorDocument(JS_ERROR_CASES_APP, error, index),
  })),
];

/** Deletes the JS errors by their ids, leaving the rest of the data stream. */
export const deleteJsErrorData = async (esClient: EsClient): Promise<void> => {
  await esClient.deleteByQuery({
    index: INDEX,
    query: { ids: { values: documents.map(({ id }) => id) } },
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Indexes the JS errors, replacing what an interrupted run left behind. */
export const ingestJsErrorData = async (esClient: EsClient): Promise<void> => {
  // Data streams only accept `create`, which would keep a leftover document's old body.
  await deleteJsErrorData(esClient);
  const { errors, items } = await esClient.bulk({
    refresh: 'wait_for',
    operations: documents.flatMap(({ id, document }) => [
      { create: { _index: INDEX, _id: id } },
      document,
    ]),
  });
  const failure = items.find((item) => item.create?.error);
  if (errors && failure) {
    throw new Error(`Could not ingest the JS error data: ${JSON.stringify(failure)}`);
  }
};
