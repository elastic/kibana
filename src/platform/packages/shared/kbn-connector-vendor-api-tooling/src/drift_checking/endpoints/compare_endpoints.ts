/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointsFile, OptionPlan } from '@kbn/connector-specs/server';
import { optionHosts, planOption } from '@kbn/connector-specs/server';
import type { VendorHost } from './extractors';

export interface AddedHost extends VendorHost {
  /** The option that gives the host, when the file can take it without a person. */
  readonly plan: Extract<OptionPlan, { servers: readonly string[] }>;
}

export type ReviewKind = 'removed' | 'changed' | 'new-domain' | 'unmatched' | 'value-rejected';

/** A difference that needs a person. */
export interface ReviewItem {
  readonly kind: ReviewKind;
  readonly key: string;
  /** The variable whose `match` rejects the vendor's value `key`, for a rejected value. */
  readonly variable?: string;
  /** What the file declares, for a removed or changed host, or the `match` for a rejected value. */
  readonly declared?: string;
  /** What the vendor publishes, for a new or changed host. */
  readonly vendor?: string;
}

/**
 * - `unchanged`: the file and the vendor agree.
 * - `changed`: they differ; `added` can be applied, `review` needs a person.
 * - `unparsable`: the source was read but no hosts were found in it.
 * - `unreachable`: the source didn't load.
 */
export interface EndpointsDrift {
  readonly status: 'unchanged' | 'changed' | 'unparsable' | 'unreachable';
  readonly url: string;
  readonly added: readonly AddedHost[];
  readonly review: readonly ReviewItem[];
  readonly error?: string;
}

type Accepted = NonNullable<NonNullable<EndpointsFile['source']>['accepted']>;

/**
 * What the file declares against what the vendor publishes, by name (a platform id) or, when the
 * vendor gives none, by host. A host the vendor adds goes in `added` when it fits a server of the
 * file on a domain the file knows; anything else, and every host the vendor drops or moves, is
 * left for review. `accepted` hosts are known differences and are not reported.
 */
export const compareEndpoints = (
  file: EndpointsFile,
  vendor: readonly VendorHost[],
  url: string,
  accepted: Partial<Accepted> = {}
): EndpointsDrift => {
  const declared = new Map(optionHosts(file).map(({ key, host }) => [key, host]));
  const extra = new Set(accepted.extra ?? []);
  const missing = new Set(accepted.missing ?? []);
  const added: AddedHost[] = [];
  const review: ReviewItem[] = [];
  const vendorKeys = new Set(vendor.map(({ key }) => key));
  for (const { key, host } of vendor) {
    const known = declared.get(key);
    if (known === host) continue;
    if (known !== undefined) {
      if (!missing.has(host) && !extra.has(known)) {
        review.push({ kind: 'changed', key, declared: known, vendor: host });
      }
      continue;
    }
    if (missing.has(host) || [...declared.values()].includes(host)) continue;
    const plan = planOption(file, host);
    if ('servers' in plan) {
      added.push({ key, host, plan });
    } else {
      review.push({
        kind: plan.reason === 'new-domain' ? 'new-domain' : 'unmatched',
        key,
        vendor: host,
      });
    }
  }
  for (const [key, host] of declared) {
    if (!vendorKeys.has(key) && !extra.has(host)) {
      review.push({ kind: 'removed', key, declared: host });
    }
  }
  return {
    status: added.length > 0 || review.length > 0 ? 'changed' : 'unchanged',
    url,
    added,
    review,
  };
};
