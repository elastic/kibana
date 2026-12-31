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
import type { EmulatorEvidence } from './emulator_evidence';
import { confirmedCode, gatherEmulatorEvidence, needsEmulatorEvidence } from './emulator_evidence';
import { portConnectorsWithSpecs } from './port_connectors';
import type { VendorSpecStatus } from './vendor_spec_facts';
import { vendorSpecFactsOf } from './vendor_spec_facts';

/** One action of one connector: whether the declarative format can express it, and what's left. */
export interface PortabilityDocument {
  readonly connector_id: string;
  readonly action: string;
  /** `portable`: the format can express it today; `not_portable`: it can't, see `blocker`. */
  readonly state: 'portable' | 'not_portable';
  /** Why it isn't portable, or what a portable action still lacks; `null` when nothing. */
  readonly code: PortabilityReasonCode | null;
  readonly reason: string | null;
  /**
   * For a `not_portable` action: the sub-issue of elastic/kibana#310028 whose change to the format,
   * the actions framework or the connector would unlock it, or `never`. `null` for a portable
   * action, and for one whose port failed.
   */
  readonly blocker: string | null;
  /**
   * The checks on its input the format can't keep, such as item counts and patterns, and
   * `null` for an action without a declarative form.
   */
  readonly loosened: readonly string[] | null;
  /** Whether it would return other data than the handler does; `null` likewise. */
  readonly reshaped: boolean | null;
  /**
   * The most distinct vendor operations the action called in one run against the connector's
   * vendor spec, for a portable action, a `handler_default` or `config_default` one, or one whose handler failed on a
   * placeholder response; `null` for the others, and without a vendor spec.
   */
  readonly emulator_operations: number | null;
  readonly vendor_spec: VendorSpecStatus;
  readonly exemption_api_type: string | null;
  readonly exemption_reason: string | null;
  readonly exemption_blocked_by: number | null;
}

/** A portable action a spec lacks, with the code of its document, which says why. */
export type MissingAction = Pick<PortabilityDocument, 'action' | 'code'>;

/** The declarative spec of a connector's portable actions. */
export interface PortedSpec {
  readonly connectorId: string;
  /** `undefined` when no request can test the connector, which a spec needs. */
  readonly yaml: string | undefined;
  /**
   * The portable actions it lacks: all of them without a spec, otherwise those whose request the
   * port didn't record, such as one a handler only makes after a check of its own.
   */
  readonly missing: readonly MissingAction[];
}

/**
 * The portability documents of `collectPortability`, and the spec of each connector with a portable
 * action, which holds the actions the documents call portable, but for its `missing` ones.
 */
export const collectPortabilityWithSpecs = async (
  options: PortConnectorsOptions = {}
): Promise<{ documents: PortabilityDocument[]; specs: PortedSpec[] }> => {
  const exemptions = readExemptions();
  const { results, specFor } = await portConnectorsWithSpecs(options);
  const found = new Map(
    (await listConnectors()).map((entry) => [entry.connector.metadata.id, entry])
  );
  const manifests = new Map<string, Awaited<ReturnType<typeof readManifest>>>();
  for (const [id, { directory }] of found) {
    manifests.set(id, await readManifest(directory));
  }
  const factsOf = ({ connector, action }: { connector: string; action: string }) =>
    vendorSpecFactsOf(action, {
      manifest: manifests.get(connector),
      exemption: exemptions[connector],
    });

  // What an empty placeholder response can hide is checked against a run with the vendor spec's
  // realistic ones, where the connector has one.
  const toCheck = Object.entries(
    Object.groupBy(
      results.filter(
        (result) => needsEmulatorEvidence(result) && factsOf(result).status === 'tracked'
      ),
      ({ connector }) => connector
    )
  );
  const evidence = new Map<string, EmulatorEvidence>();
  for (const [id, checked] of toCheck) {
    const entry = found.get(id);
    const gathered =
      entry &&
      (await gatherEmulatorEvidence({
        connector: entry.connector,
        directory: entry.directory,
        actions: (checked ?? []).map(({ action }) => action),
      }));
    for (const [action, gatheredEvidence] of Object.entries(gathered ?? {})) {
      evidence.set(`${id} ${action}`, gatheredEvidence);
    }
  }

  const documents = results.map((result): PortabilityDocument => {
    const { connector, action, state, reason, loosened, reshaped } = result;
    const facts = factsOf(result);
    const seen = evidence.get(`${connector} ${action}`);
    const code = confirmedCode(result.code, seen);
    const reclassified = code !== result.code;
    return {
      connector_id: connector,
      action,
      state: reclassified ? 'not_portable' : state,
      code,
      reason:
        reclassified && seen
          ? `${reason === null ? '' : `${reason}; `}run against the vendor's spec, one run calls ${seen.operations} operations`
          : reason,
      blocker: code === null ? null : PORTABILITY_CODES[code].blocker,
      loosened: reclassified ? null : loosened,
      reshaped: reclassified ? null : reshaped,
      emulator_operations: seen?.operations ?? null,
      vendor_spec: facts.status,
      exemption_api_type: facts.exemptionApiType,
      exemption_reason: facts.exemptionReason,
      exemption_blocked_by: facts.exemptionBlockedBy,
    };
  });

  const portable = Object.groupBy(
    documents.filter(({ state }) => state === 'portable'),
    ({ connector_id: id }) => id
  );
  const specs = Object.entries(portable).map(([connectorId, actions = []]): PortedSpec => {
    const names = actions.map(({ action }) => action);
    const spec = specFor.get(connectorId)?.(names);
    const missing = actions
      .filter(({ action }) => !spec?.actions.includes(action))
      .map(({ action, code }) => ({ action, code }));
    return { connectorId, yaml: spec?.yaml, missing };
  });
  return { documents, specs };
};

/** One portability document per action of every connector in `all_specs.ts`, or of `connectorIds`. */
export const collectPortability = async (
  options: PortConnectorsOptions = {}
): Promise<PortabilityDocument[]> => (await collectPortabilityWithSpecs(options)).documents;
