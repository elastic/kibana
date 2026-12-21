/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NotesTelemetryEvent } from './types';
import { NotesEventTypes } from './types';

export const openNoteInExpandableFlyoutClickedEvent: NotesTelemetryEvent = {
  eventType: NotesEventTypes.OpenNoteInExpandableFlyoutClicked,
  schema: {
    location: {
      type: 'text',
      _meta: {
        description: 'Table ID or timeline ID',
        optional: false,
      },
    },
  },
};

export const addNoteFromExpandableFlyoutClickedEvent: NotesTelemetryEvent = {
  eventType: NotesEventTypes.AddNoteFromExpandableFlyoutClicked,
  schema: {
    isRelatedToATimeline: {
      type: 'boolean',
      _meta: {
        description: 'If the note was added related to a saved timeline',
        optional: false,
      },
    },
  },
};

const selectionModeSchema = {
  type: 'keyword',
  _meta: {
    description: 'Whether the analyst selected rows (ids) or all matching alerts (selectAll)',
    optional: false,
  },
} as const;

export const bulkAddNoteSubmittedEvent: NotesTelemetryEvent = {
  eventType: NotesEventTypes.BulkAddNoteSubmitted,
  schema: {
    selectionMode: selectionModeSchema,
    selectedCount: {
      type: 'integer',
      _meta: { description: 'Number of alerts the note was sent to', optional: false },
    },
    createdCount: {
      type: 'integer',
      _meta: { description: 'Number of notes created', optional: false },
    },
  },
};

export const bulkAddNoteFailedEvent: NotesTelemetryEvent = {
  eventType: NotesEventTypes.BulkAddNoteFailed,
  schema: {
    selectionMode: selectionModeSchema,
    failureCount: {
      type: 'integer',
      _meta: {
        description:
          'Number of alerts that did not get the note. Omitted when a select-all request fails, because the selection size is unknown.',
        optional: true,
      },
    },
  },
};

export const notesTelemetryEvents = [
  openNoteInExpandableFlyoutClickedEvent,
  addNoteFromExpandableFlyoutClickedEvent,
  bulkAddNoteSubmittedEvent,
  bulkAddNoteFailedEvent,
];
