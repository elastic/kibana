/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EXTERNAL_RESUME_FORM_INTERNAL_API_PATH,
  fillExternalResumePath,
} from '@kbn/workflows/common/hitl';
import type { FormInputIssue } from '@kbn/workflows/spec/lib/form_inputs';
import type { FormInputs, FormUi } from '@kbn/workflows/spec/schema/triggers/form_trigger_schema';

/** The base route of the form app. */
export const WORKFLOW_FORM_APP_ROUTE = '/forms';

/**
 * The form URL. The space prefix (`/s/{space}`) comes before it. The link id is the only credential:
 * it names one form and holds its secret, so the URL shows no workflow or form id.
 */
export const WORKFLOW_FORM_PATH = `${WORKFLOW_FORM_APP_ROUTE}/{formLinkId}`;

/** The JSON API of a form. GET returns the form definition. POST submits the form. */
export const WORKFLOW_FORM_API_PATH = '/internal/workflows/forms/{formLinkId}';

/** What the form app needs to draw the form. Never the workflow steps or YAML. */
export interface WorkflowFormDefinition {
  title: string;
  description?: string;
  inputs?: FormInputs;
  ui?: FormUi;
}

/** The `attributes` of a 400 from the submit route: one issue per invalid field. */
export interface WorkflowFormSubmitErrorAttributes {
  issues: FormInputIssue[];
}

const FORM_PATH_PATTERN = new RegExp(`^${WORKFLOW_FORM_APP_ROUTE}/([A-Za-z0-9_-]+)/?$`);

/** Reads the form link id from a form URL path without the base path. */
export const parseWorkflowFormPath = (path: string): string | undefined =>
  FORM_PATH_PATTERN.exec(path)?.[1];

/** Builds the JSON API path of a form, without the base path. */
export const getWorkflowFormApiPath = (formLinkId: string): string =>
  WORKFLOW_FORM_API_PATH.replace('{formLinkId}', formLinkId);

const RESUME_FORM_PATH_PATTERN = new RegExp(
  `^${WORKFLOW_FORM_APP_ROUTE}/resume/([^/]+)/([^/]+)/?$`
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
