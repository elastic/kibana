/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractCall } from './emulator_types';

// The token call each response answers, which its URL doesn't tell apart from an overlapping one's.
const tokenCalls = new WeakMap<Response, ContractCall>();

/** Remembers the call to a token or authorization URL that an emulator's response answers. */
export const rememberTokenCall = (response: Response, call: ContractCall): void => {
  tokenCalls.set(response, call);
};

/** The call to a token or authorization URL that an emulator's response answers, if it was one. */
export const tokenCallOf = (response: Response): ContractCall | undefined =>
  tokenCalls.get(response);
