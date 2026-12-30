/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isHttpFetchError } from '@kbn/server-route-repository-client';

/** A diagnostic of a draft that does not compile, as the preview route returns it. */
export interface PreviewDiagnostic {
  code: string;
  message: string;
  /** JSON pointer into the unit as sent, when the compiler has one. */
  path?: string;
}

export const PREVIEW_FAILURE_KIND = {
  /** 400 with diagnostics: the draft does not compile. */
  rejectedDraft: 'rejectedDraft',
  /** 400 without diagnostics: Kibana or the service refused the request. */
  refused: 'refused',
  forbidden: 'forbidden',
  notFound: 'notFound',
  tooLarge: 'tooLarge',
  /** 429: no free preview slot for the project. */
  busy: 'busy',
  /** 501: the service is deployed but cannot answer this call yet. */
  notAvailable: 'notAvailable',
  /** 503: Kibana has no preview service configured. */
  notConfigured: 'notConfigured',
  /** 502 and anything else. */
  failed: 'failed',
  aborted: 'aborted',
} as const;

export type PreviewFailure =
  | { kind: typeof PREVIEW_FAILURE_KIND.rejectedDraft; diagnostics: PreviewDiagnostic[] }
  | { kind: typeof PREVIEW_FAILURE_KIND.refused; detail?: string }
  | { kind: typeof PREVIEW_FAILURE_KIND.failed; detail?: string }
  | {
      kind:
        | typeof PREVIEW_FAILURE_KIND.forbidden
        | typeof PREVIEW_FAILURE_KIND.notFound
        | typeof PREVIEW_FAILURE_KIND.tooLarge
        | typeof PREVIEW_FAILURE_KIND.busy
        | typeof PREVIEW_FAILURE_KIND.notAvailable
        | typeof PREVIEW_FAILURE_KIND.notConfigured
        | typeof PREVIEW_FAILURE_KIND.aborted;
    };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

const readDiagnostics = (data: Record<string, unknown>): PreviewDiagnostic[] =>
  Array.isArray(data.diagnostics)
    ? data.diagnostics.flatMap((diagnostic): PreviewDiagnostic[] => {
        if (!isRecord(diagnostic) || typeof diagnostic.message !== 'string') {
          return [];
        }
        const { code, message, path } = diagnostic;
        return [
          {
            code: typeof code === 'string' ? code : '',
            message,
            ...(typeof path === 'string' ? { path } : {}),
          },
        ];
      })
    : [];

// A `DOMException` from an aborted fetch, or the abort error the fixture client raises.
const isAbortError = (error: unknown): boolean => isRecord(error) && error.name === 'AbortError';

/**
 * What a failed `sample` or `simulate` call means for the pane. The reason the service gave is in
 * `attributes.data.detail` or `attributes.data.diagnostics`, never in the message: the message
 * only names the call and the status. This is the one place that reads them.
 */
export const toPreviewFailure = (error: unknown): PreviewFailure => {
  if (isAbortError(error)) {
    return { kind: PREVIEW_FAILURE_KIND.aborted };
  }
  if (!isHttpFetchError(error)) {
    return { kind: PREVIEW_FAILURE_KIND.failed };
  }
  const body: unknown = error.body;
  const attributes = isRecord(body) ? body.attributes : undefined;
  const data = isRecord(attributes) && isRecord(attributes.data) ? attributes.data : {};
  const detail = readText(data.detail);
  const status =
    isRecord(body) && typeof body.statusCode === 'number'
      ? body.statusCode
      : error.response?.status;

  switch (status) {
    case 400: {
      const diagnostics = readDiagnostics(data);
      if (diagnostics.length > 0) {
        return { kind: PREVIEW_FAILURE_KIND.rejectedDraft, diagnostics };
      }
      // Without a detail, Kibana's own request checks refused it and the message says why.
      const reason = detail ?? (isRecord(body) ? readText(body.message) : undefined);
      return { kind: PREVIEW_FAILURE_KIND.refused, ...(reason ? { detail: reason } : {}) };
    }
    case 403:
      return { kind: PREVIEW_FAILURE_KIND.forbidden };
    case 404:
      return { kind: PREVIEW_FAILURE_KIND.notFound };
    case 413:
      return { kind: PREVIEW_FAILURE_KIND.tooLarge };
    case 429:
      return { kind: PREVIEW_FAILURE_KIND.busy };
    case 501:
      return { kind: PREVIEW_FAILURE_KIND.notAvailable };
    case 503:
      return { kind: PREVIEW_FAILURE_KIND.notConfigured };
    default:
      return { kind: PREVIEW_FAILURE_KIND.failed, ...(detail ? { detail } : {}) };
  }
};

/**
 * Whether nothing may call the preview again in this session. Kibana logs each 501 and 503 of
 * these routes as an error, and neither goes away by asking again.
 */
export const isSessionStopping = (failure: PreviewFailure): boolean =>
  failure.kind === PREVIEW_FAILURE_KIND.notAvailable ||
  failure.kind === PREVIEW_FAILURE_KIND.notConfigured;
