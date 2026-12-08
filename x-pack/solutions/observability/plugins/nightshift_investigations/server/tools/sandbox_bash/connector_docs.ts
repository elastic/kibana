/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import elasticDoc from './connector_docs/elastic.md.text';
import githubDoc from './connector_docs/github.md.text';
import newRelicDoc from './connector_docs/newrelic.md.text';
import ownershipDoc from './connector_docs/ownership.md.text';
import pagerDutyDoc from './connector_docs/pagerduty.md.text';
import rootlyDoc from './connector_docs/rootly.md.text';

export const CONNECTOR_MANIFEST_PATH = '/workspace/connectors.md';
/** Per-connector usage guides, read on demand by the agent. */
export const CONNECTOR_DOCS_ROOT = '/workspace/.connector-docs';
export const ELASTIC_MANIFEST_PATH = `${CONNECTOR_DOCS_ROOT}/elastic.md`;

export interface ConnectorDoc {
  service: string;
  path: string;
  content: string;
}

/** Service usage guides, seeded regardless of which connectors are assigned. */
export const CONNECTOR_DOCS: readonly ConnectorDoc[] = [
  { service: 'Elasticsearch', path: ELASTIC_MANIFEST_PATH, content: elasticDoc },
  { service: 'GitHub', path: `${CONNECTOR_DOCS_ROOT}/github.md`, content: githubDoc },
  { service: 'New Relic', path: `${CONNECTOR_DOCS_ROOT}/newrelic.md`, content: newRelicDoc },
  { service: 'PagerDuty', path: `${CONNECTOR_DOCS_ROOT}/pagerduty.md`, content: pagerDutyDoc },
  { service: 'Rootly', path: `${CONNECTOR_DOCS_ROOT}/rootly.md`, content: rootlyDoc },
  // Not a connector: the guide for the `ownership.report` tool, listed with the others.
  { service: 'Ownership', path: `${CONNECTOR_DOCS_ROOT}/ownership.md`, content: ownershipDoc },
];
