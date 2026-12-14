/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceStart } from '@kbn/core/public';
import {
  AGENT_BUILDER_EVENT_TYPES,
  type FileRejectedReason,
  type FileUploadFailureReason,
  type FileUploadOutcome,
} from '@kbn/agent-builder-common';

type ReportEvent = AnalyticsServiceStart['reportEvent'];

/**
 * File events for images, PDFs and text files. Never send the file name or its content.
 * `mimeType` defaults to the browser's type: pass the resolved one when the browser may not know it.
 */

/** A file was added to the message. Each added file ends with one `reportFileUploadFinished`. */
export const reportFileAdded = (reportEvent: ReportEvent, file: File, mimeType = file.type) => {
  reportEvent(AGENT_BUILDER_EVENT_TYPES.FileAdded, { mime_type: mimeType, file_size: file.size });
};

export const reportFileUploadFinished = (
  reportEvent: ReportEvent,
  {
    file,
    mimeType = file.type,
    outcome,
    reason,
  }: {
    file: File;
    mimeType?: string;
    outcome: FileUploadOutcome;
    reason?: FileUploadFailureReason;
  }
) => {
  reportEvent(AGENT_BUILDER_EVENT_TYPES.FileUploadFinished, {
    outcome,
    mime_type: mimeType,
    file_size: file.size,
    ...(reason ? { reason } : {}),
  });
};

/**
 * Reports how the upload or read of an added file ended. An aborted one is cancelled, even when
 * it ended just before: the user removed the file or left the conversation.
 */
export const reportFileWorkFinished = (
  reportEvent: ReportEvent,
  {
    file,
    mimeType,
    aborted,
    failureReason,
  }: {
    file: File;
    mimeType: string;
    aborted: boolean;
    failureReason?: FileUploadFailureReason;
  }
) => {
  if (aborted) {
    reportFileUploadFinished(reportEvent, { file, mimeType, outcome: 'cancelled' });
  } else if (failureReason) {
    reportFileUploadFinished(reportEvent, {
      file,
      mimeType,
      outcome: 'failed',
      reason: failureReason,
    });
  } else {
    reportFileUploadFinished(reportEvent, { file, mimeType, outcome: 'success' });
  }
};

/** A file was refused before it was added to the message. */
export const reportFileRejected = (
  reportEvent: ReportEvent,
  {
    file,
    mimeType = file.type,
    reason,
  }: { file: File; mimeType?: string; reason: FileRejectedReason }
) => {
  reportEvent(AGENT_BUILDER_EVENT_TYPES.FileRejected, {
    reason,
    mime_type: mimeType,
    file_size: file.size,
  });
};
