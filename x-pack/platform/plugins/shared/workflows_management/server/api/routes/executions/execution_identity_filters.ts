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
      meta: {
        availability: { stability: 'tech_preview', since: '9.7.0' },
        description: 'Profile UID of the user whose permissions the execution used.',
      },
    })
  ),
  ranAsServiceAccountId: schema.maybe(
    schema.string({
      minLength: 1,
      maxLength: MAX_FILTER_VALUE_LENGTH,
      meta: {
        availability: { stability: 'stable', since: '9.7.0' },
        description:
          'Filter by the ID of the service account the execution ran as, as set in `settings.run_as`. Includes accounts inherited from a parent workflow. For the ID format, refer to [Run a workflow as a service account](https://www.elastic.co/docs/explore-analyze/workflows/authoring-techniques/run-workflow-as-service-account#assign-workflow-service-account).',
      },
    })
  ),
  runAsMode: schema.maybe(
    schema.oneOf(
      EXECUTION_RUN_AS_MODES.map((mode) => schema.literal(mode)) as [Type<ExecutionRunAsMode>],
      {
        meta: {
          availability: { stability: 'tech_preview', since: '9.7.0' },
          description:
            "Filter by whose permissions the execution used: `owner` for the workflow owner, `initiator` for the user who started the execution, or `service_account`. Executions that used neither their own nor an inherited `settings.run_as` don't match any value.",
        },
      }
    )
  ),
};
