/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { IsolateHostStepId } from './isolate_host/isolate_host_step_common';

/**
 * Every response action step id, in registration order. The server and public registration tests assert
 * that each side registers exactly these ids, so the two step lists cannot drift and the workflows step
 * registry never sees a duplicate id.
 */
export const RESPONSE_ACTION_STEP_IDS: readonly string[] = [IsolateHostStepId];
