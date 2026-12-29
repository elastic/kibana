/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointsDrift, ReviewItem } from './compare_endpoints';

const reviewText = ({ kind, key, variable, declared, vendor }: ReviewItem): string => {
  switch (kind) {
    case 'removed':
      return `${key}: the vendor no longer lists ${declared}`;
    case 'changed':
      return `${key}: declared ${declared}, the vendor lists ${vendor}`;
    case 'value-rejected':
      return `${variable} "${key}" is served by the vendor but does not match ${declared}`;
    case 'new-domain':
      return `${key}: ${vendor} is on a domain the file doesn't know`;
    default:
      return `${key}: ${vendor} fits none of the servers`;
  }
};

/** One line, or several, for the log: what differs and what a refresh did about it. */
export const describeEndpointsDrift = (
  { status, url, added, review, error }: EndpointsDrift,
  written: readonly string[] = []
): string => {
  if (status === 'unreachable') return `${url} didn't load: ${error}`;
  if (status === 'unparsable') return `couldn't read hosts from ${url}: ${error}`;
  if (status === 'unchanged') return 'the hosts match the vendor';
  return [
    `${added.length} added, ${review.length} to review (${url})`,
    ...added.map(
      ({ key, host }) => `  + ${key}: ${host}${written.includes(key) ? ' (written)' : ''}`
    ),
    ...review.map((item) => `  ! ${reviewText(item)}`),
  ].join('\n');
};
