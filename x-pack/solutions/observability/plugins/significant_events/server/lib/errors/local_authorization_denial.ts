/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const LOCAL_AUTHORIZATION_DENIAL = Symbol('localAuthorizationDenial');

export const markLocalAuthorizationDenial = <T extends Error>(error: T): T => {
  Object.defineProperty(error, LOCAL_AUTHORIZATION_DENIAL, { value: true });
  return error;
};

export const isLocalAuthorizationDenial = (error: unknown): boolean =>
  error instanceof Error && LOCAL_AUTHORIZATION_DENIAL in error;
