/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

/** UI event the design tool emits with a validated draft, for the Streams Map to stage. */
export const STREAMS_UNIT_DRAFT_UI_EVENT = 'streams:unit_draft';

/** Attachment the Streams Map keeps in the chat: the unit as it stands on the Map, unsaved edits included. */
export const STREAMS_UNIT_ATTACHMENT_TYPE = 'streams.unit';

/** One attachment per unit, so the Map replaces it on every edit and never stacks copies. */
export const getStreamsUnitAttachmentId = (unitId: string): string => `streams-unit-${unitId}`;

/** Session tag of the chat the Streams Map opens, so it resumes its own conversation. */
export const STREAMS_MAP_CHAT_SESSION_TAG = 'streams-map';

/** What the Streams Map shares with the chat. */
export interface StreamsUnitAttachmentData {
  unit_id: string;
  unit: StreamsUnit.Configuration;
  /** Whether `unit` differs from the saved unit. */
  has_unsaved_changes: boolean;
  /** False when the user can view the Map and cannot change it. */
  can_edit: boolean;
}

/**
 * A component the user asked for that the draft leaves out: it needs a secret, and the Map takes
 * secrets only in its own forms, so the user adds it there.
 */
export interface UnitDraftSetupItem {
  component_type: string;
  name: string;
}

/** Payload of {@link STREAMS_UNIT_DRAFT_UI_EVENT}. */
export interface UnitDraftUiEventData {
  unit_id: string;
  unit: StreamsUnit.Configuration;
  summary: string;
  needs_setup: UnitDraftSetupItem[];
}
