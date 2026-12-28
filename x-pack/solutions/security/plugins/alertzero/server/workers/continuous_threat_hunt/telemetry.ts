/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@kbn/core/server';
import {
  HUNT_REPORT_HUNT_STATUSES,
  HUNT_REPORT_MINT_SUPPRESSIONS,
  HUNT_REPORT_PACKAGE_STATUSES,
  type HuntReportHuntStatus,
  type HuntReportMintSuppression,
  type HuntReportPackageStatus,
} from '../../../common/workers/continuous_threat_hunt/telemetry';
import {
  ALERTZERO_TELEMETRY_PREFIX,
  ENVELOPE_SCHEMA,
  countField,
  flagField,
  optionalInvestigationIdField,
  vocabularyField,
  type AlertZeroEnvelope,
} from '../../telemetry/worker_event_fields';

export const CONTINUOUS_THREAT_HUNT_TELEMETRY_EVENTS = {
  HuntReportCompleted: `${ALERTZERO_TELEMETRY_PREFIX}_hunt_report_completed`,
} as const;

export interface AlertZeroHuntReportCompletedPayload extends AlertZeroEnvelope {
  closed_clean: boolean;
  coverage_kis_skipped: number;
  coverage_kis_written: number;
  has_confirmed_hit: boolean;
  hunt_status: HuntReportHuntStatus;
  investigation_id?: string;
  mint_suppression: HuntReportMintSuppression;
  package_status: HuntReportPackageStatus;
  proposals_dispatch_failed: number;
  proposals_prepared: number;
  tier2_invoked?: boolean;
  unlinked_matches: number;
  unlinked_matches_check_failed: number;
  unlinked_matches_suspected: number;
}

export interface ContinuousThreatHuntTelemetryEventPayloads {
  [CONTINUOUS_THREAT_HUNT_TELEMETRY_EVENTS.HuntReportCompleted]: AlertZeroHuntReportCompletedPayload;
}

export const ALERTZERO_HUNT_REPORT_COMPLETED_EVENT: EventTypeOpts<AlertZeroHuntReportCompletedPayload> =
  {
    eventType: CONTINUOUS_THREAT_HUNT_TELEMETRY_EVENTS.HuntReportCompleted,
    schema: {
      ...ENVELOPE_SCHEMA,
      closed_clean: flagField(
        'Whether a run with no confirmed hit closed the Investigation: as benign, or as `other` for a `retired_incomplete` run. That run is true too, although part of the report was never searched. False when a retired run flagged matches that nothing ties to the report for review (`unlinked_matches`): the Investigation stays open with an Analyst recommendation'
      ),
      coverage_kis_skipped: countField('Coverage knowledge items packaging did not write'),
      coverage_kis_written: countField(
        'Coverage knowledge items packaging wrote for Detection Watch'
      ),
      has_confirmed_hit: flagField(
        'Whether the hunt cleared the confirmed-hit bar. A Behavior Hunt match that nothing ties to the report does not clear it and is counted in `unlinked_matches`'
      ),
      hunt_status: vocabularyField(
        "The hunt child's result status (`unknown` is any other value)",
        HUNT_REPORT_HUNT_STATUSES
      ),
      investigation_id: optionalInvestigationIdField(
        "The report's Investigation; joins to its close and reopen. Absent only when `package_status` is `run_incomplete`, because the Worker could not find or create the Investigation"
      ),
      mint_suppression: vocabularyField(
        'Why packaging held back its Proposals',
        HUNT_REPORT_MINT_SUPPRESSIONS
      ),
      package_status: vocabularyField("Packaging's own status", HUNT_REPORT_PACKAGE_STATUSES),
      proposals_dispatch_failed: countField('Proposal gates that failed to launch'),
      proposals_prepared: countField('Proposals packaging prepared and launched a gate for'),
      tier2_invoked: {
        type: 'boolean',
        _meta: {
          description:
            'Whether the hunt ran Behavior Hunt (behavioral queries); absent when the Worker did not pass it',
          optional: true,
        },
      },
      unlinked_matches: countField(
        'Behavior Hunt matches that nothing ties to the report. A packaged run counts only the matches packaging flagged for review (zero when a confirmed finding corroborates the technique), and the fallback when packaging fails counts the `unlinked_to_report` coverage gaps, one per technique, read from the first 100 gaps'
      ),
      unlinked_matches_check_failed: countField(
        'Those of `unlinked_matches` whose model check returned no answer: its call failed or timed out, or the hunt ran out of time first. Zero when the core flag `alertzero.hunt.matchValidation.enabled` switches the check off, so read it with that flag'
      ),
      unlinked_matches_suspected: countField(
        'Those of `unlinked_matches` that a model read as a Suspected hit. Zero when the core flag `alertzero.hunt.matchValidation.enabled` switches the check off, so read it with that flag'
      ),
    },
  };

export const CONTINUOUS_THREAT_HUNT_TELEMETRY_EVENT_TYPES = [
  ALERTZERO_HUNT_REPORT_COMPLETED_EVENT,
] as const;
