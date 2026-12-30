/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * The step id of the `if` zone the engine wraps around a step that carries an `if:` guard. The
 * execution graph builder and the readers of the run (the workflow graph) share it, so a guard that
 * was false can be told apart from a step that never started.
 */
export const getIfGuardStepId = (stepId: string): string => `if_${stepId}`;
