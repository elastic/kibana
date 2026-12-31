/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FormInputIssue } from '../spec/lib/form_inputs';
import type { FormInputs, FormUi } from '../spec/schema/triggers/form_trigger_schema';

/** The base route of the form app. */
export const WORKFLOW_FORM_APP_ROUTE = '/forms';

/**
 * The form URL. The space prefix (`/s/{space}`) comes before it. The link id is the only credential:
 * it names one form and holds its secret, so the URL shows no workflow or form id.
 */
export const WORKFLOW_FORM_PATH = `${WORKFLOW_FORM_APP_ROUTE}/{formLinkId}`;

/** The JSON API of a form. GET returns the form definition. POST submits the form. */
export const WORKFLOW_FORM_API_PATH = '/internal/workflows/forms/{formLinkId}';

/**
 * The largest JSON body of a submit, in bytes, for a form and for the form of a `waitForInput`
 * step. The submit routes reject a larger body with a 413, and the form app checks it first.
 */
export const WORKFLOW_FORM_BODY_MAX_BYTES = 64 * 1024;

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
