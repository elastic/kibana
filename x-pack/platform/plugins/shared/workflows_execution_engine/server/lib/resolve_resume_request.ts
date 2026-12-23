/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';

/** The request a resume answered by a person hands off with, by whose identity the run acts as. */
export const resolveResumeRequest = (
  { effectiveIdentity }: Pick<EsWorkflowExecution, 'effectiveIdentity'>,
  approverRequest: KibanaRequest
): KibanaRequest => {
  switch (effectiveIdentity?.type) {
    case undefined:
    case 'service_account':
      // A bound run mints its service account when it resumes, with the approver as its caller.
      return approverRequest;
    case 'user':
      throw Boom.badRequest(
        `Resuming a workflow that runs as its ${effectiveIdentity.mode} isn't supported yet.`
      );
  }
};
