/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID } from '@kbn/alertzero-common';
import { makeScopedResolveHostEnrollment } from '../../services/fleet/resolve_host_enrollment';
import { getCheckEndpointProposalTargetsStepDefinition } from '../../step_types/check_endpoint_proposal_targets';
import type { WorkerServerDefinition } from '../types';

export const endpointAnalysisServerDefinition: WorkerServerDefinition = {
  workerId: SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
  getStepDefinitions: (context) => {
    // No ES client: only the agent id is needed here, not the endpoint's capabilities. A lookup
    // Fleet cannot answer (a failed request, or no Fleet at all) throws, so the target check fails
    // instead of dropping targets as unenrolled.
    const getResolveHostEnrollment = makeScopedResolveHostEnrollment(
      context.getFleetAgentService,
      context.logger,
      { onLookupFailure: 'throw' }
    );
    return [
      getCheckEndpointProposalTargetsStepDefinition({
        getResolveHostEnrollment: (spaceId) => getResolveHostEnrollment(spaceId),
      }),
    ];
  },
};
