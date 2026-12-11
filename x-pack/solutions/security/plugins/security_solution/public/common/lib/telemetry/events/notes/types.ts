/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/public';

interface OpenNoteInExpandableFlyoutClickedParams {
  location: string;
}

interface AddNoteFromExpandableFlyoutClickedParams {
  isRelatedToATimeline: boolean;
}

interface BulkAddNoteSubmittedParams {
  selectionMode: 'ids' | 'selectAll';
  selectedCount: number;
  createdCount: number;
}

interface BulkAddNoteFailedParams {
  selectionMode: 'ids' | 'selectAll';
  failureCount?: number;
}

export enum NotesEventTypes {
  OpenNoteInExpandableFlyoutClicked = 'Open Note In Expandable Flyout Clicked',
  AddNoteFromExpandableFlyoutClicked = 'Add Note From Expandable Flyout Clicked',
  BulkAddNoteSubmitted = 'Bulk Add Note Submitted',
  BulkAddNoteFailed = 'Bulk Add Note Failed',
}

export interface NotesTelemetryEventsMap {
  [NotesEventTypes.OpenNoteInExpandableFlyoutClicked]: OpenNoteInExpandableFlyoutClickedParams;
  [NotesEventTypes.AddNoteFromExpandableFlyoutClicked]: AddNoteFromExpandableFlyoutClickedParams;
  [NotesEventTypes.BulkAddNoteSubmitted]: BulkAddNoteSubmittedParams;
  [NotesEventTypes.BulkAddNoteFailed]: BulkAddNoteFailedParams;
}

export interface NotesTelemetryEvent {
  eventType: NotesEventTypes;
  schema: RootSchema<NotesTelemetryEventsMap[NotesEventTypes]>;
}
