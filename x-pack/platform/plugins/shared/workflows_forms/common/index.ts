/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
