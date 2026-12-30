/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { pick } from 'lodash';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { recordActions } from '../record_connectors/record/record_actions';
import { readFixtures } from '../shared/common/fixtures';
import { offlineFetch, SILENT_LOG } from '../shared/common/vendor_api_files';
import { loadVendorSpecs } from '../shared/spec/load_vendor_specs';
import type { PortabilityReasonCode } from './portability_codes';

/** What running an action against the connector's vendor spec showed. */
export interface EmulatorEvidence {
  /** The most distinct vendor operations one run called: alternatives of other runs don't add up. */
  readonly operations: number;
  /** Whether the handler failed on the emulator's realistic response. */
  readonly threw: boolean;
}

/** A handler that throws on the recording client's placeholder response, as the port saw it. */
const THROWN_ON_PLACEHOLDER_RESPONSE = /^it throws after its request, on the response:/;

/**
 * Whether the port's classification of an action rests on a handler failing on a placeholder
 * response, which a realistic one can confirm or contradict.
 */
export const needsEmulatorEvidence = ({
  code,
  reason,
}: {
  readonly code: PortabilityReasonCode | null;
  readonly reason: string | null;
}): boolean => code === 'response_type' && THROWN_ON_PLACEHOLDER_RESPONSE.test(reason ?? '');

/**
 * Runs `actions` of a connector against its committed vendor spec, offline, and reports what each
 * did. `undefined` when the connector's artifacts can't be loaded.
 */
export const gatherEmulatorEvidence = async ({
  connector,
  directory,
  actions,
}: {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  readonly actions: readonly string[];
}): Promise<Record<string, EmulatorEvidence> | undefined> => {
  try {
    const { specs } = await loadVendorSpecs({
      directory,
      fetchText: offlineFetch('portability reads the committed snapshots'),
      log: SILENT_LOG,
    });
    const recording = await recordActions({
      // Only these actions need evidence, and the test never does.
      connector: {
        ...connector,
        actions: pick(connector.actions, actions),
        test: { ...connector.test, enabled: false },
      },
      specs,
      fixtures: await readFixtures(directory),
    });
    return Object.fromEntries(
      actions.map((action) => [
        action,
        {
          operations: recording.operationsPerRun[action] ?? 0,
          threw: recording.findings.some(
            (finding) => finding.kind === 'handler-error' && finding.action === action
          ),
        },
      ])
    );
  } catch {
    // Without evidence the port's own classification stands.
    return undefined;
  }
};

/**
 * The code an action has once the evidence is in. A handler that called several vendor operations
 * in one run made chained requests, which no declarative format expresses, whatever it did to the response.
 */
export const confirmedCode = (
  code: PortabilityReasonCode | null,
  evidence: EmulatorEvidence | undefined
): PortabilityReasonCode | null =>
  code === 'response_type' && evidence !== undefined && evidence.operations >= 2
    ? 'chained_requests'
    : code;
