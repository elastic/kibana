/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isRecord } from '../emulator/schema/schema_walk';
import { RESPONSE_PATH } from './recording_client';

export interface ResponseMapping {
  readonly dataPath?: string;
  readonly outputKey?: string;
}

const pathOf = (value: unknown): string | undefined => {
  if (typeof value !== 'function' && !isRecord(value)) {
    return undefined;
  }
  const found = (value as unknown as Record<symbol, unknown>)[RESPONSE_PATH];
  return typeof found === 'string' ? found : undefined;
};

const strip = (responsePath: string): string =>
  responsePath
    .split('.')
    .filter((segment) => !segment.includes('('))
    .slice(1)
    .join('.');

/** The response data the handler returns, as `dataPath` and `outputKey`. */
export const toResponse = (
  output: unknown
): { response: ResponseMapping | undefined; reshaped: boolean } => {
  const direct = pathOf(output);
  if (direct !== undefined) {
    const dataPath = strip(direct);
    return { response: dataPath ? { dataPath } : undefined, reshaped: false };
  }
  if (!isRecord(output)) {
    return { response: undefined, reshaped: true };
  }
  const entries = Object.entries(output);
  const [[onlyKey, onlyValue] = []] = entries;
  const onlyPath = pathOf(onlyValue);
  if (entries.length === 1 && onlyPath !== undefined) {
    const dataPath = strip(onlyPath);
    return { response: { ...(dataPath && { dataPath }), outputKey: onlyKey }, reshaped: false };
  }
  const paths: string[] = [];
  const collect = (value: unknown, depth: number): void => {
    const found = pathOf(value);
    if (found !== undefined) {
      paths.push(strip(found));
    } else if (depth < 6 && (isRecord(value) || Array.isArray(value))) {
      Object.values(value).forEach((nested) => collect(nested, depth + 1));
    }
  };
  collect(output, 0);
  const parents = paths
    .filter((found) => found !== '')
    .map((found) => found.split('.').slice(0, -1));
  if (parents.length === 0) {
    return { response: undefined, reshaped: true };
  }
  const common: string[] = [];
  for (
    let index = 0;
    parents.every((segments) => index < segments.length && segments[index] === parents[0][index]);
    index++
  ) {
    common.push(parents[0][index]);
  }
  return {
    response: common.length > 0 ? { dataPath: common.join('.') } : undefined,
    reshaped: true,
  };
};
