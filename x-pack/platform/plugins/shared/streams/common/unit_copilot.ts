/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

/** UI event the design tool emits with a validated draft, for the Streams Map to stage. */
export const STREAMS_UNIT_DRAFT_UI_EVENT = 'streams:unit_draft';

/** Attachment the Streams Map keeps in the chat: the unit as a save would send it, unsaved edits included. */
export const STREAMS_UNIT_ATTACHMENT_TYPE = 'streams.unit';

/** One attachment per unit, so the Map replaces it on every edit and never stacks copies. */
export const getStreamsUnitAttachmentId = (unitId: string): string => `streams-unit-${unitId}`;

/** Session tag of the chat the Streams Map opens, so it resumes its own conversation. */
export const STREAMS_MAP_CHAT_SESSION_TAG = 'streams-map';

export interface StreamsUnitAttachmentData {
  unit_id: string;
  unit: StreamsUnit.Configuration;
  has_unsaved_changes: boolean;
  can_edit: boolean;
}

/** A component the draft leaves out because it needs a secret, which the Map takes only in its own forms. */
export interface UnitDraftSetupItem {
  component_type: string;
  name: string;
}

/** Payload of {@link STREAMS_UNIT_DRAFT_UI_EVENT}. */
export interface UnitDraftUiEventData {
  unit_id: string;
  unit: StreamsUnit.Configuration;
  /** The unit the draft was made from. The Map stages the draft only while it still shows this unit. */
  based_on: StreamsUnit.Configuration;
  summary: string;
  needs_setup: UnitDraftSetupItem[];
}
