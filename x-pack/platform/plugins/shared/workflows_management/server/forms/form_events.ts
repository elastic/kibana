/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AnalyticsServiceSetup, RootSchema } from '@kbn/core/server';
import type { WorkflowFormRequestOutcome } from '../api/routes/utils/workflow_audit_logging';

export const FORM_VIEWED_EVENT_TYPE = 'workflows_form_viewed';
export const FORM_SUBMITTED_EVENT_TYPE = 'workflows_form_submitted';

/** The usage counter type of each submit outcome. Counters hold no URL, secret, IP, or value. */
export const FORM_SUBMISSION_COUNTER_TYPES: Partial<Record<WorkflowFormRequestOutcome, string>> = {
  submitted: 'accepted',
  invalid_input: 'invalid_input',
  not_found: 'not_found',
  rate_limited: 'rate_limited',
  error: 'error',
};

/**
 * One load or submit of a form URL. Holds no URL, link id, secret, IP, field name, or value.
 * `workflowId` is the id that other Workflows events report too. An author can set it, or Kibana
 * makes it from the workflow name, so it is not opaque.
 */
export interface FormRequestEvent {
  /** Set once the secret matched, so a wrong link reports no workflow. */
  workflowId?: string;
  outcome: string;
  /** The fields the form declares (viewed), or the field names the visitor sent (submitted). */
  fieldCount?: number;
  /** The fields that failed validation. Only for an invalid submit. */
  invalidFieldCount?: number;
}

const formRequestSchema: RootSchema<FormRequestEvent> = {
  workflowId: {
    type: 'keyword',
    _meta: { description: 'Id of the workflow of the form, once the link matched', optional: true },
  },
  outcome: {
    type: 'keyword',
    _meta: {
      description:
        'Result: served, submitted, invalid_input, not_found, rate_limited or error (internal failure)',
    },
  },
  fieldCount: {
    type: 'integer',
    _meta: {
      description:
        'Fields the form declares (viewed), or field names in the submitted body (submitted)',
      optional: true,
    },
  },
  invalidFieldCount: {
    type: 'integer',
    _meta: { description: 'Fields that failed validation in an invalid submit', optional: true },
  },
};

/** Registers the form events. Call once during plugin setup, only with forms enabled. */
export const registerFormEventTypes = (
  analytics: Pick<AnalyticsServiceSetup, 'registerEventType'>
): void => {
  analytics.registerEventType<FormRequestEvent>({
    eventType: FORM_VIEWED_EVENT_TYPE,
    schema: formRequestSchema,
  });
  analytics.registerEventType<FormRequestEvent>({
    eventType: FORM_SUBMITTED_EVENT_TYPE,
    schema: formRequestSchema,
  });
};
