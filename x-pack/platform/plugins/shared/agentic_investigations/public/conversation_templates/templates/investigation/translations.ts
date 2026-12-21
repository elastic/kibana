/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

export const RUNNING_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.runningLabel',
  { defaultMessage: 'Investigating' }
);

/** List-card status next to the age while a worker is running. */
export const IN_PROGRESS_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.inProgressLabel',
  { defaultMessage: 'In progress' }
);

export const moreEntitiesLabel = (count: number): string =>
  i18n.translate('xpack.agenticInvestigations.investigations.moreEntities', {
    defaultMessage: '+{count}',
    values: { count },
  });

/** Shown for an investigation Agent Builder has not titled yet and that has no subject to name. */
export const NEW_INVESTIGATION_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigations.newInvestigationTitle',
  { defaultMessage: 'New investigation' }
);

export const updatedAgoLabel = (age: React.ReactNode): React.ReactNode =>
  React.createElement(FormattedMessage, {
    id: 'xpack.agenticInvestigations.investigations.updatedAgo',
    defaultMessage: 'Updated {age}',
    values: { age },
  });

/** Read by screen readers next to the dot on an investigation the viewer has not seen since it finished. */
export const NEW_RESULT_SCREEN_READER_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.newResultScreenReaderLabel',
  { defaultMessage: 'New result' }
);

/** Accessible name of a clickable card the viewer has not seen since it finished; it replaces the card's content for screen readers. */
export const newResultCardAriaLabel = (title: string) =>
  i18n.translate('xpack.agenticInvestigations.investigations.newResultCardAriaLabel', {
    defaultMessage: '{title}, new result',
    values: { title },
  });

export const FAILED_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedLabel',
  {
    defaultMessage: 'Failed',
  }
);

export const INCOMPLETE_LABEL = i18n.translate(
  'xpack.agenticInvestigations.investigations.incompleteLabel',
  { defaultMessage: 'Incomplete' }
);

export const FAILED_CALLOUT_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutTitle',
  { defaultMessage: 'Investigation failed' }
);

export const FAILED_CALLOUT_BODY = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutBody',
  { defaultMessage: "The agent couldn't run, so no results are available." }
);

export const INCOMPLETE_CALLOUT_TITLE = i18n.translate(
  'xpack.agenticInvestigations.investigations.incompleteCalloutTitle',
  { defaultMessage: 'Investigation incomplete' }
);

export const INCOMPLETE_CALLOUT_BODY = i18n.translate(
  'xpack.agenticInvestigations.investigations.incompleteCalloutBody',
  { defaultMessage: "The agent couldn't retrieve all results, so this output is incomplete." }
);

export const FAILURE_REASON_TIMED_OUT = i18n.translate(
  'xpack.agenticInvestigations.investigations.failureReasonTimedOut',
  { defaultMessage: 'The run took longer than its time limit.' }
);

export const FAILURE_REASON_CANCELLED = i18n.translate(
  'xpack.agenticInvestigations.investigations.failureReasonCancelled',
  { defaultMessage: 'The run was cancelled before it finished.' }
);

export const FAILED_CALLOUT_CLOSE = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutClose',
  { defaultMessage: 'Close' }
);

export const FAILED_CALLOUT_RETRY = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutRetry',
  { defaultMessage: 'Retry' }
);

export const FAILED_CALLOUT_RETRY_ERROR = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutRetryError',
  { defaultMessage: 'Could not retry the investigation' }
);

export const FAILED_CALLOUT_RETRYING = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutRetrying',
  { defaultMessage: 'Retrying…' }
);

export const FAILED_CALLOUT_RETRY_STARTED = i18n.translate(
  'xpack.agenticInvestigations.investigations.failedCalloutRetryStarted',
  { defaultMessage: 'Retrying the investigation' }
);
