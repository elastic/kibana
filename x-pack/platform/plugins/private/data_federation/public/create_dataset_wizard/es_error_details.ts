/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The parts of an Elasticsearch error the wizard shows: the `type` and `reason` of
 * `{ "error": { "root_cause": [...], "type": "...", "reason": "..." }, "status": 4xx/5xx }`.
 */
export interface EsErrorDetails {
  type?: string;
  reason: string;
  status?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

const fromErrorCause = (cause: unknown, status?: number): EsErrorDetails | undefined => {
  if (!isRecord(cause)) {
    return undefined;
  }
  const rootCause = Array.isArray(cause.root_cause) ? cause.root_cause[0] : undefined;
  const reason =
    asString(cause.reason) ?? (isRecord(rootCause) ? asString(rootCause.reason) : undefined);
  if (!reason) {
    return undefined;
  }
  return {
    reason,
    type: asString(cause.type) ?? (isRecord(rootCause) ? asString(rootCause.type) : undefined),
    status,
  };
};

/**
 * Reads the Elasticsearch error out of whatever a failed request throws: an `EsError` or search
 * error (`attributes.error`), an `HttpFetchError` (`body.error` or `body.attributes.error`), an
 * Elasticsearch client error (`meta.body.error`), or a plain `Error` (`message`).
 */
export const getEsErrorDetails = (error: unknown): EsErrorDetails | undefined => {
  if (!isRecord(error)) {
    return typeof error === 'string' && error.trim() ? { reason: error } : undefined;
  }
  const { body, attributes, meta } = error;
  const bodyRecord = isRecord(body) ? body : undefined;
  const metaBody = isRecord(meta) && isRecord(meta.body) ? meta.body : undefined;
  const status =
    asNumber(error.statusCode) ??
    asNumber(error.status) ??
    asNumber(bodyRecord?.statusCode) ??
    asNumber(bodyRecord?.status) ??
    asNumber(metaBody?.status);

  const bodyAttributes = bodyRecord?.attributes;
  const candidates: unknown[] = [
    isRecord(attributes) ? attributes.error : undefined,
    isRecord(bodyAttributes) ? bodyAttributes.error : undefined,
    bodyRecord?.error,
    metaBody?.error,
  ];
  for (const candidate of candidates) {
    const details = fromErrorCause(candidate, status);
    if (details) {
      return details;
    }
  }

  const message = asString(bodyRecord?.message) ?? asString(error.message);
  return message ? { reason: message, status } : undefined;
};

/** Wraps a rejection in an `Error` that keeps the Elasticsearch error fields it carried. */
export const toError = (error: unknown): Error => {
  if (error instanceof Error) {
    return error;
  }
  const message = getEsErrorDetails(error)?.reason ?? String(error);
  return isRecord(error)
    ? Object.assign(new Error(message), error, { message })
    : new Error(message);
};
