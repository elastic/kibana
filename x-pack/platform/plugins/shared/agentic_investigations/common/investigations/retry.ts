/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The workflow run that retrying a failed or incomplete investigation started. */
export interface RetryInvestigationResponse {
  conversation_id: string;
  workflow_execution_id: string;
}
