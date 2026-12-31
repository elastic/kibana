/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The `fullName` field to spread into an account. It is present only for a non-empty string, so a
 * missing, empty or non-string full name is left out either way.
 */
export const toFullNameField = (fullName: string | null | undefined): { fullName?: string } =>
  typeof fullName === 'string' && fullName !== '' ? { fullName } : {};
