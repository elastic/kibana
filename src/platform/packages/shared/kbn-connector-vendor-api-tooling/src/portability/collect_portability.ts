/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readExemptions } from '../record_connectors/connector_coverage/exemptions';
import { listConnectors } from '../shared/common/find_connector';
import { readManifest } from '../shared/common/vendor_api_files';
import type { PortabilityReasonCode } from './portability_codes';
import { PORTABILITY_CODES } from './portability_codes';
import type { PortConnectorsOptions } from './port_connectors';
import { portConnectors } from './port_connectors';
import type { VendorSpecStatus } from './vendor_spec_facts';
import { vendorSpecFactsOf } from './vendor_spec_facts';

/** One action of one connector: whether the declarative format can express it, and what's left. */
export interface PortabilityDocument {
  readonly connector_id: string;
  readonly action: string;
  /** `portable`: the format can express it today; `not_portable`: it can't, see \`blocker\`. */
  readonly state: 'portable' | 'not_portable';
  /** Why it isn't portable, or what a portable action still lacks; `null` when nothing. */
  readonly code: PortabilityReasonCode | null;
  readonly reason: string | null;
  /**
   * For a `not_portable` action: the sub-issue of elastic/kibana#310028 whose format change would
   * unlock it, or \`never\`. \`null\` for a portable action.
   */
  readonly blocker: string | null;
  readonly vendor_spec: VendorSpecStatus;
  readonly exemption_api_type: string | null;
  readonly exemption_reason: string | null;
  readonly exemption_blocked_by: number | null;
}

/** One portability document per action of every connector in `all_specs.ts`, or of `connectorIds`. */
export const collectPortability = async (
  options: PortConnectorsOptions = {}
): Promise<PortabilityDocument[]> => {
  const exemptions = readExemptions();
  const results = await portConnectors(options);
  const directories = new Map(
    (await listConnectors()).map(({ connector, directory }) => [connector.metadata.id, directory])
  );
  const manifests = new Map<string, Awaited<ReturnType<typeof readManifest>>>();
  for (const [id, directory] of directories) {
    manifests.set(id, await readManifest(directory));
  }
  return results.map(({ connector, action, state, code, reason }): PortabilityDocument => {
    const facts = vendorSpecFactsOf(action, {
      manifest: manifests.get(connector),
      exemption: exemptions[connector],
    });
    return {
      connector_id: connector,
      action,
      state,
      code,
      reason,
      blocker: code === null ? null : PORTABILITY_CODES[code].blocker,
      vendor_spec: facts.status,
      exemption_api_type: facts.exemptionApiType,
      exemption_reason: facts.exemptionReason,
      exemption_blocked_by: facts.exemptionBlockedBy,
    };
  });
};
