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
import { PORTABILITY_CODES } from './portability_codes';

/** What running an action against the connector's vendor spec showed. */
export interface EmulatorEvidence {
  /** The most distinct vendor operations one run called: alternatives of other runs don't add up. */
  readonly operations: number;
  /** Whether the handler failed on the emulator's realistic response. */
  readonly threw: boolean;
}

/** A handler that throws on the recording client's placeholder response, as the port saw it. */
const DEPENDS_ON_RESPONSE =
  /^it throws after its request, on the response:|^it only uses \S+ after its request, on the response$/;

/**
 * Whether a realistic response can contradict what the port found: that a handler fails on the
 * response, or that it makes one request and nothing, or only its own fallback for an input, keeps
 * it from being portable. The recording client's response is empty, so a handler that looks
 * something up first, and finds nothing, stops before its next request.
 */
export const needsEmulatorEvidence = ({
  state,
  code,
  reason,
}: {
  readonly state: 'portable' | 'not_portable';
  readonly code: PortabilityReasonCode | null;
  readonly reason: string | null;
}): boolean =>
  state === 'portable' ||
  code === 'handler_default' ||
  code === 'config_default' ||
  (code === 'response_type' && DEPENDS_ON_RESPONSE.test(reason ?? ''));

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

const canBeChained = (code: PortabilityReasonCode | null): boolean =>
  code === null ||
  code === 'response_type' ||
  code === 'handler_default' ||
  code === 'config_default' ||
  PORTABILITY_CODES[code].state === 'portable';

/**
 * The code an action has once the evidence is in. A handler that called several vendor operations
 * in one run made chained requests, which the format doesn't express, whatever it did to the response.
 */
export const confirmedCode = (
  code: PortabilityReasonCode | null,
  evidence: EmulatorEvidence | undefined
): PortabilityReasonCode | null =>
  evidence !== undefined && evidence.operations >= 2 && canBeChained(code)
    ? 'chained_requests'
    : code;
