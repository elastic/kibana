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
 * The page URL. The space prefix (`/s/{space}`) comes before it. The link id is the only credential:
 * it names one page and holds its secret, so the URL shows no workflow or page id.
 */
export const WORKFLOW_PAGE_PATH = `${WORKFLOW_PAGE_APP_ROUTE}/{pageLinkId}`;

/** The JSON API of a page. GET returns the form definition. POST submits the form. */
export const WORKFLOW_PAGE_API_PATH = '/internal/workflows/pages/{pageLinkId}';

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

const PAGE_PATH_PATTERN = new RegExp(`^${WORKFLOW_PAGE_APP_ROUTE}/([A-Za-z0-9_-]+)/?$`);

/** Reads the page link id from a page URL path without the base path. */
export const parseWorkflowPagePath = (path: string): string | undefined =>
  PAGE_PATH_PATTERN.exec(path)?.[1];

/** Builds the JSON API path of a page, without the base path. */
export const getWorkflowPageApiPath = (pageLinkId: string): string =>
  WORKFLOW_PAGE_API_PATH.replace('{pageLinkId}', pageLinkId);
