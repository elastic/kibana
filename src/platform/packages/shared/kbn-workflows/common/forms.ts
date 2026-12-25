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
 * The file upload API of a form. POST takes the raw file bytes and returns a file token. The form
 * sends the token as the value of the file field.
 */
export const WORKFLOW_FORM_FILES_API_PATH = `${WORKFLOW_FORM_API_PATH}/files`;

/** The request header with the file name of an upload, URI-encoded. */
export const WORKFLOW_FORM_FILE_NAME_HEADER = 'x-workflow-form-file-name';

/** The request header with the MIME type of an upload. The body is `application/octet-stream`. */
export const WORKFLOW_FORM_FILE_TYPE_HEADER = 'x-workflow-form-file-type';

/** The JSON Schema `format` of a file field: `type: string, format: file`. */
export const WORKFLOW_FORM_FILE_FORMAT = 'file';

/** The largest file a form accepts, in bytes. */
export const WORKFLOW_FORM_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** The response of a form file upload. */
export interface WorkflowFormFileUploadResponse {
  /** The value the form sends for the file field. */
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
}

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
