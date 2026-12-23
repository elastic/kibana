/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type Type } from '@kbn/config-schema';
import { EXECUTION_RUN_AS_MODES, type ExecutionRunAsMode } from '@kbn/workflows';
import { MAX_FILTER_VALUE_LENGTH } from '../utils/route_constants';

export const executionIdentityFilters = {
  ranAsProfileUid: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_FILTER_VALUE_LENGTH,
      meta: { description: 'Profile UID of the user whose permissions the execution used.' },
    })
  ),
  ranAsServiceAccountId: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_FILTER_VALUE_LENGTH,
      meta: {
        description: 'Service account ID used by the execution, including inherited accounts.',
      },
    })
  ),
  runAsMode: schema.maybe(
    schema.oneOf(
      EXECUTION_RUN_AS_MODES.map((mode) => schema.literal(mode)) as [Type<ExecutionRunAsMode>],
      { meta: { description: 'Filter by the recorded run identity mode.' } }
    )
  ),
};
