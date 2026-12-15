/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SERVICE_ACCOUNT_NAME_MAX_LENGTH } from './constants';

/**
 * Derives an account name from a full name, for the create form to prefill. It follows the Spaces
 * URL identifier (`toSpaceIdentifier`), and adds hyphen and underscore cleanup so that the result
 * satisfies `SERVICE_ACCOUNT_NAME_REGEX`. It is empty for a full name with no Latin letters or
 * digits.
 */
export const toServiceAccountName = (fullName: string): string =>
  fullName
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, SERVICE_ACCOUNT_NAME_MAX_LENGTH);
