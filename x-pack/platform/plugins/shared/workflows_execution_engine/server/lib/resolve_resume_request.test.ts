/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import { resolveResumeRequest } from './resolve_resume_request';

describe('resolveResumeRequest', () => {
  const approverRequest = httpServerMock.createKibanaRequest();

  it('resumes a run without an identity as the approver', () => {
    expect(resolveResumeRequest({}, approverRequest)).toBe(approverRequest);
  });

  it('hands a service account run to its binding with the approver as caller', () => {
    expect(
      resolveResumeRequest(
        { effectiveIdentity: { type: 'service_account', id: 'kibana/runner' } },
        approverRequest
      )
    ).toBe(approverRequest);
  });

  it.each(['owner', 'initiator'] as const)('refuses %s without a matching definition', (mode) => {
    expect(() =>
      resolveResumeRequest(
        {
          effectiveIdentity: {
            type: 'user',
            mode,
            username: 'alice',
            realm: 'native',
            profileUid: 'u_alice',
          },
        },
        approverRequest
      )
    ).toThrow(
      mode === 'initiator'
        ? 'Choose Owner or a service account'
        : `Run as ${mode} isn't supported on this path yet.`
    );
  });
});
