/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXTERNAL_RESUME_FORM_APP_PATH,
  EXTERNAL_RESUME_FORM_INTERNAL_API_PATH,
  fillExternalResumePath,
} from '@kbn/workflows/common/hitl';
import { WORKFLOW_FORM_API_PATH, WORKFLOW_FORM_APP_ROUTE } from '@kbn/workflows/common/forms';

const FORM_PATH_PATTERN = new RegExp(`^${WORKFLOW_FORM_APP_ROUTE}/([A-Za-z0-9_-]+)/?$`);

/** Reads the form link id from a form URL path without the base path. */
export const parseWorkflowFormPath = (path: string): string | undefined =>
  FORM_PATH_PATTERN.exec(path)?.[1];

/**
 * Returns one stable path per forms page type, so telemetry events group by page and do not store
 * the form link ID, the execution ID or the step ID. Returns `undefined` for a path outside the
 * forms app.
 */
export const getStableWorkflowFormPath = (path: string): string | undefined => {
  if (!path.startsWith(`${WORKFLOW_FORM_APP_ROUTE}/`)) {
    return undefined;
  }
  return path.startsWith(`${WORKFLOW_FORM_APP_ROUTE}/resume/`)
    ? `${WORKFLOW_FORM_APP_ROUTE}/resume/[executionId]/[stepId]`
    : `${WORKFLOW_FORM_APP_ROUTE}/[formLinkId]`;
};

/** Builds the JSON API path of a form, without the base path. */
export const getWorkflowFormApiPath = (formLinkId: string): string =>
  WORKFLOW_FORM_API_PATH.replace('{formLinkId}', formLinkId);

const RESUME_FORM_PATH_PATTERN = new RegExp(
  `^${EXTERNAL_RESUME_FORM_APP_PATH.replace('{executionId}', '([^/]+)').replace(
    '{stepId}',
    '([^/]+)'
  )}/?$`
);

/**
 * The form the app renders: a workflow form, or the external input form of a `waitForInput` step.
 * The form link id or the resume token is the only credential.
 */
export type WorkflowFormTarget =
  | { kind: 'form'; formLinkId: string }
  | { kind: 'resume'; executionId: string; stepId: string; token: string };

const decodeSegment = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

/** Reads the form target from a URL path without the base path, and its query string. */
export const parseWorkflowFormLocation = (
  path: string,
  search: string
): WorkflowFormTarget | undefined => {
  const formLinkId = parseWorkflowFormPath(path);
  if (formLinkId) {
    return { kind: 'form', formLinkId };
  }
  const match = RESUME_FORM_PATH_PATTERN.exec(path);
  const executionId = match && decodeSegment(match[1]);
  const stepId = match && decodeSegment(match[2]);
  const token = new URLSearchParams(search).get('token');
  return executionId && stepId && token
    ? { kind: 'resume', executionId, stepId, token }
    : undefined;
};

/** The JSON API request of a form target, without the base path. */
export const getWorkflowFormApiRequest = (
  target: WorkflowFormTarget
): { path: string; query?: { token: string } } =>
  target.kind === 'form'
    ? { path: getWorkflowFormApiPath(target.formLinkId) }
    : {
        path: fillExternalResumePath(EXTERNAL_RESUME_FORM_INTERNAL_API_PATH, target),
        query: { token: target.token },
      };
