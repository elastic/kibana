/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';

/** The media type of a `Content-Type`, lowercase and without parameters such as `charset`. */
export const getMediaType = (contentType = ''): string =>
  contentType.split(';')[0].trim().toLowerCase();

/**
 * Whether a content type is one JSON document: `application/json`, a `+json` type, or
 * `application/x-amz-json-1.0` and `-1.1`, which AWS's JSON RPC protocols send.
 */
export const isJsonMediaType = (contentType?: string): boolean =>
  /[/+]json$|^application\/x-amz-json-1\.[01]$/.test(getMediaType(contentType));

// HTTP sends no body with these, though specs such as Jira's declare content for 204 responses.
export const NULL_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

/** A header's value, whatever the case of its name. */
export const getHeader = (
  headers: Readonly<Record<string, string>> | undefined,
  name: string
): string | undefined => {
  const lowercase = name.toLowerCase();
  return Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === lowercase)?.[1];
};

/** Query or form parameters by name, with the values of repeated ones as an array. */
export const toParameterRecord = (
  parameters: URLSearchParams
): Record<string, string | string[]> => {
  const record: Record<string, string | string[]> = {};
  for (const name of new Set(parameters.keys())) {
    const values = parameters.getAll(name);
    record[name] = values.length === 1 ? values[0] : values;
  }
  return record;
};
