/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@kbn/core/server';
import {
  ALERTZERO_TELEMETRY_PREFIX,
  countField,
  vocabularyField,
} from '../telemetry/worker_event_fields';

export const HUNT_LIBRARY_TELEMETRY_EVENTS = {
  HuntSessionPreserved: `${ALERTZERO_TELEMETRY_PREFIX}_hunt_session_preserved`,
  HuntEvidenceAppended: `${ALERTZERO_TELEMETRY_PREFIX}_hunt_evidence_appended`,
  HuntContinued: `${ALERTZERO_TELEMETRY_PREFIX}_hunt_continued`,
  HuntInvestigationCreated: `${ALERTZERO_TELEMETRY_PREFIX}_hunt_investigation_created`,
} as const;

/** What started the Hunt that created an Investigation. Only a person does so until the worker ships. */
export const HUNT_INVESTIGATION_TRIGGERS = ['manual'] as const;

export type HuntInvestigationTrigger = (typeof HUNT_INVESTIGATION_TRIGGERS)[number];

/** Rows a Hunt Library preservation put on an Investigation. Never the rows, query or filters. */
export interface AlertZeroHuntEvidencePreservedPayload {
  /** Evidence rows this request added. */
  added_count: number;
  /** Unique evidence rows on the Investigation afterwards. */
  evidence_count: number;
  hunt_id: string;
}

export interface AlertZeroHuntContinuedPayload {
  hunt_id: string;
}

export interface AlertZeroHuntInvestigationCreatedPayload {
  hunt_id: string;
  trigger: HuntInvestigationTrigger;
}

export interface HuntLibraryTelemetryEventPayloads {
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntSessionPreserved]: AlertZeroHuntEvidencePreservedPayload;
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntEvidenceAppended]: AlertZeroHuntEvidencePreservedPayload;
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntContinued]: AlertZeroHuntContinuedPayload;
  [HUNT_LIBRARY_TELEMETRY_EVENTS.HuntInvestigationCreated]: AlertZeroHuntInvestigationCreatedPayload;
}

const HUNT_ID_DESCRIPTION =
  'Stable id of the checked-in curated hunt (a seeded definition id). Never the query, filters or any selected evidence';

const huntIdField = () =>
  ({ type: 'keyword', _meta: { description: HUNT_ID_DESCRIPTION, optional: false } }) as const;

export const ALERTZERO_HUNT_SESSION_PRESERVED_EVENT: EventTypeOpts<AlertZeroHuntEvidencePreservedPayload> =
  {
    eventType: HUNT_LIBRARY_TELEMETRY_EVENTS.HuntSessionPreserved,
    schema: {
      added_count: countField('Evidence rows this preservation added'),
      evidence_count: countField('Unique evidence rows on the Investigation afterwards'),
      hunt_id: huntIdField(),
    },
  };

export const ALERTZERO_HUNT_EVIDENCE_APPENDED_EVENT: EventTypeOpts<AlertZeroHuntEvidencePreservedPayload> =
  {
    eventType: HUNT_LIBRARY_TELEMETRY_EVENTS.HuntEvidenceAppended,
    schema: {
      added_count: countField('Evidence rows this preservation added'),
      evidence_count: countField('Unique evidence rows on the Investigation afterwards'),
      hunt_id: huntIdField(),
    },
  };

export const ALERTZERO_HUNT_CONTINUED_EVENT: EventTypeOpts<AlertZeroHuntContinuedPayload> = {
  eventType: HUNT_LIBRARY_TELEMETRY_EVENTS.HuntContinued,
  schema: { hunt_id: huntIdField() },
};

export const ALERTZERO_HUNT_INVESTIGATION_CREATED_EVENT: EventTypeOpts<AlertZeroHuntInvestigationCreatedPayload> =
  {
    eventType: HUNT_LIBRARY_TELEMETRY_EVENTS.HuntInvestigationCreated,
    schema: {
      hunt_id: huntIdField(),
      trigger: vocabularyField(
        'What started the hunt whose evidence created the Investigation',
        HUNT_INVESTIGATION_TRIGGERS
      ),
    },
  };

export const HUNT_LIBRARY_TELEMETRY_EVENT_TYPES = [
  ALERTZERO_HUNT_SESSION_PRESERVED_EVENT,
  ALERTZERO_HUNT_EVIDENCE_APPENDED_EVENT,
  ALERTZERO_HUNT_CONTINUED_EVENT,
  ALERTZERO_HUNT_INVESTIGATION_CREATED_EVENT,
] as const;
