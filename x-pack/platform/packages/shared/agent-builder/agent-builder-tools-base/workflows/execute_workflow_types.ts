/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowExecutionState } from './get_execution_state';

export type WorkflowExecutionResult =
  | {
      success: true;
      execution: WorkflowExecutionState;
      /** Set when the wait for completion ran out before the workflow finished. */
      waitTimedOutAfterSec?: number;
    }
  | { success: false; error: string };
