/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

/** One call Kibana made to streams-config-distributor, and what the distributor answered. */
export interface RecordedExchange {
  method: string;
  /** The path with the unit id replaced, so the run-unique id of a test still matches. */
  pathTemplate: string;
  /** A hash of the request body without the fields that change on every run. */
  requestKey: string;
  /** The body that produced the key, kept so a person can read the fixture. */
  request?: unknown;
  status: number;
  /** Only the headers a replay needs. */
  headers: Record<string, string>;
  body: string;
}

export interface DistributorRecording {
  version: 1;
  exchanges: RecordedExchange[];
}

/**
 * Fields that differ on every run for the same unit. The sealed credentials carry a fresh nonce, and
 * the config hash is computed over them.
 */
const VOLATILE_REQUEST_FIELDS: readonly string[] = ['credentials', 'config_hash'];

/** What replaces the sealed credential that the distributor writes into a compiled config. */
export const SEALED_PLACEHOLDER = 'sealed: v1.REDACTED';

const SEALED_VALUE_PATTERN = /sealed: v1\.[A-Za-z0-9._-]+/g;

/** Replaces every sealed credential in a text. A replay never reads it, and it comes from a real key. */
export const redactSealedValues = (text: string): string =>
  text.replace(SEALED_VALUE_PATTERN, SEALED_PLACEHOLDER);

/** The recording with its sealed credentials replaced. */
export const redactRecording = (recording: DistributorRecording): DistributorRecording =>
  JSON.parse(redactSealedValues(JSON.stringify(recording)));

export const findSealedValues = (text: string): string[] => text.match(SEALED_VALUE_PATTERN) ?? [];

const PATH_TEMPLATES: ReadonlyArray<{ method: string; pattern: RegExp; template: string }> = [
  { method: 'PUT', pattern: /^\/v1\/units\/[^/]+$/, template: '/v1/units/{id}' },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const toPathTemplate = ({ method, path }: { method: string; path: string }): string =>
  PATH_TEMPLATES.find(
    ({ method: templateMethod, pattern }) => templateMethod === method && pattern.test(path)
  )?.template ?? path;

/** The parsed body without the volatile fields. A body that is not JSON is kept as text. */
export const normalizeRequestBody = (body: string | undefined): unknown => {
  if (body === undefined || body === '') {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }

  if (!isRecord(parsed)) {
    return parsed;
  }

  return Object.fromEntries(
    Object.entries(parsed).filter(([key]) => !VOLATILE_REQUEST_FIELDS.includes(key))
  );
};

const stableStringify = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};

/** An empty key means the request has no body, such as the component catalogue `GET`. */
export const getRequestKey = (body: string | undefined): string => {
  const normalized = normalizeRequestBody(body);
  if (normalized === undefined) {
    return '';
  }
  return createHash('sha256')
    .update(stableStringify(normalized), 'utf8')
    .digest('hex')
    .slice(0, 16);
};

export interface ExchangeLookup {
  exchange: RecordedExchange | undefined;
  pathTemplate: string;
  requestKey: string;
}

/** Finds the recorded answer for a request. The lookup also returns the key, to name it on a miss. */
export const findExchange = (
  { exchanges }: DistributorRecording,
  { method, path, body }: { method: string; path: string; body: string | undefined }
): ExchangeLookup => {
  const pathTemplate = toPathTemplate({ method, path });
  const requestKey = getRequestKey(body);

  return {
    exchange: exchanges.find(
      (candidate) =>
        candidate.method === method &&
        candidate.pathTemplate === pathTemplate &&
        candidate.requestKey === requestKey
    ),
    pathTemplate,
    requestKey,
  };
};
