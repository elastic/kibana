/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointsFile } from '@kbn/connector-specs/server';
import type { ReviewItem } from './compare_endpoints';
import type { VendorValues } from './extractors';

/**
 * The values the vendor publishes for a variable that the file's `match` pattern rejects: the
 * connector would refuse a region the vendor serves. Variables the file doesn't declare, or
 * declares without a `match`, are not checked.
 */
export const rejectedValues = (
  file: EndpointsFile,
  vendor: readonly VendorValues[]
): ReviewItem[] =>
  vendor.flatMap(({ variable, values }) => {
    const match = file.variables?.[variable]?.match;
    if (!match) return [];
    const pattern = new RegExp(match);
    return values
      .filter((value) => !pattern.test(value))
      .map((value): ReviewItem => ({
        kind: 'value-rejected',
        key: value,
        variable,
        declared: match,
      }));
  });
