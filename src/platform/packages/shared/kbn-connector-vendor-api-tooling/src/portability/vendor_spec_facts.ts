/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VendorApiExemption } from '../record_connectors/connector_coverage/exemptions';
import type { VendorApiManifest } from '../shared/common/manifest';

/**
 * What the package knows about the vendor's API spec for one action:
 * - `tracked`: the connector is recorded and the action calls an operation a source describes;
 * - `untracked`: the connector is recorded, but the action calls no operation any source lists;
 * - `exempt`: a permanent exemption, the connector can't have a vendor spec;
 * - `temporarily_exempt`: an exemption that an issue blocks;
 * - `not_recorded`: neither a manifest nor an exemption.
 */
export type VendorSpecStatus =
  | 'tracked'
  | 'untracked'
  | 'exempt'
  | 'temporarily_exempt'
  | 'not_recorded';

export interface VendorSpecFacts {
  readonly status: VendorSpecStatus;
  /** An exemption's `apiType`, such as `no_public_spec` or `self_hosted`. */
  readonly exemptionApiType: string | null;
  readonly exemptionReason: string | null;
  /** The issue that blocks a temporary exemption. */
  readonly exemptionBlockedBy: number | null;
}

const NO_EXEMPTION = {
  exemptionApiType: null,
  exemptionReason: null,
  exemptionBlockedBy: null,
} as const;

/** The vendor-spec facts of one action, from its connector's manifest or exemption. */
export const vendorSpecFactsOf = (
  action: string,
  {
    manifest,
    exemption,
  }: {
    readonly manifest: VendorApiManifest | undefined;
    readonly exemption: VendorApiExemption | undefined;
  }
): VendorSpecFacts => {
  if (exemption) {
    return {
      status: exemption.category === 'permanent' ? 'exempt' : 'temporarily_exempt',
      exemptionApiType: exemption.apiType,
      exemptionReason: exemption.reason,
      exemptionBlockedBy: exemption.category === 'temporary' ? exemption.blockedBy : null,
    };
  }
  if (!manifest) {
    return { status: 'not_recorded', ...NO_EXEMPTION };
  }
  return {
    status: (manifest.operations[action]?.length ?? 0) > 0 ? 'tracked' : 'untracked',
    ...NO_EXEMPTION,
  };
};
