/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { ISOLATE_HOST_ROUTE_V2 } from '../../../../../../common/endpoint/constants';
import { isolateHostStepCommonDefinition } from '../../../../../../common/workflows/step_types/endpoint/response_actions/isolate_host/isolate_host_step_common';
import type { ResponseActionStepFactoryDeps } from '../factory/create_response_action_step';
import { createResponseActionStepDefinition } from '../factory/create_response_action_step';

export const createIsolateHostStepDefinition = ({
  endpointAppContextService,
}: ResponseActionStepFactoryDeps) =>
  createResponseActionStepDefinition(
    {
      definition: isolateHostStepCommonDefinition,
      kind: 'confirm',
      route: ISOLATE_HOST_ROUTE_V2,
      requirements: {
        privileges: [
          'canReadSecuritySolution',
          'canIsolateHost',
          'canAccessEndpointActionsLogManagement',
        ],
        productFeatures: [ProductFeatureSecurityKey.endpointResponseActions],
      },
      dispatchPrivilege: 'canIsolateHost',
    },
    { endpointAppContextService }
  );
