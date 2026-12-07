/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PageInputIssue } from '@kbn/workflows/spec/lib/page_inputs';
import type { PageInputs, PageUi } from '@kbn/workflows/spec/schema/triggers/page_trigger_schema';

/** The base route of the page app. */
export const WORKFLOW_PAGE_APP_ROUTE = '/pages';

/**
 * The page URL. The space prefix (`/s/{space}`) comes before it. The page id comes before the
 * secret, so the server checks the secret against the page alone before it reads the workflow.
 */
export const WORKFLOW_PAGE_PATH = `${WORKFLOW_PAGE_APP_ROUTE}/{workflowId}/{pageId}/k/{secret}`;

/**
 * The JSON API of a page. GET returns the form definition. POST submits the form. The secret
 * in the path is the credential, as in the page URL.
 */
export const WORKFLOW_PAGE_API_PATH = '/internal/workflows/pages/{workflowId}/{pageId}/k/{secret}';

/** What the page app needs to draw the form. Never the workflow steps or YAML. */
export interface WorkflowPageDefinition {
  title: string;
  description?: string;
  inputs?: PageInputs;
  ui?: PageUi;
}

/** The `attributes` of a 400 from the submit route: one issue per invalid field. */
export interface WorkflowPageSubmitErrorAttributes {
  issues: PageInputIssue[];
}

export interface WorkflowPageRef {
  workflowId: string;
  pageId: string;
  secret: string;
}

const PAGE_PATH_PATTERN = new RegExp(`^${WORKFLOW_PAGE_APP_ROUTE}/([^/]+)/([^/]+)/k/([^/]+)/?$`);

/** Reads the page ref from a page URL path without the base path. */
export const parseWorkflowPagePath = (path: string): WorkflowPageRef | undefined => {
  const match = PAGE_PATH_PATTERN.exec(path);
  if (!match) {
    return undefined;
  }
  try {
    const [, workflowId, pageId, secret] = match.map(decodeURIComponent);
    return { workflowId, pageId, secret };
  } catch {
    // A malformed escape is not a page URL.
    return undefined;
  }
};

/** Builds the JSON API path of a page, without the base path. */
export const getWorkflowPageApiPath = ({ workflowId, pageId, secret }: WorkflowPageRef): string =>
  WORKFLOW_PAGE_API_PATH.replace('{workflowId}', encodeURIComponent(workflowId))
    .replace('{pageId}', encodeURIComponent(pageId))
    .replace('{secret}', encodeURIComponent(secret));
