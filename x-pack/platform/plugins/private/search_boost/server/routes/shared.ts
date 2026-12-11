/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { boundedString, schema } from '@kbn/config-schema';
import { AuthzDisabled } from '@kbn/core-security-server';
import { MAX_NAME_LENGTH } from '../../common/validation';

export const SECURITY = { authz: AuthzDisabled.delegateToESClient };

export const NAME = boundedString({ minLength: 1, maxLength: MAX_NAME_LENGTH });

/** The `{name}` of a rule or profile in a route's path. */
export const NAME_PARAMS = schema.object({ name: NAME });

export const ruleNotFound = (name: string) => ({
  body: { message: `Boost rule [${name}] not found` },
});

export const profileNotFound = (name: string) => ({
  body: { message: `Boost profile [${name}] not found` },
});

export const isNotFound = (error: unknown) =>
  error instanceof errors.ResponseError && error.statusCode === 404;
