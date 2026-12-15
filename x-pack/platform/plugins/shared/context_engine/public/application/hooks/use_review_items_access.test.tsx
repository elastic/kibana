/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { uiPrivileges } from '../../../common/features';
import { useMemoryEnabled } from './use_memory_enabled';
import { useReviewItemsAccess } from './use_review_items_access';

jest.mock('./use_memory_enabled', () => ({ useMemoryEnabled: jest.fn() }));

const accessWith = ({
  proposals,
  canWrite = true,
}: {
  proposals?: Record<string, boolean>;
  canWrite?: boolean;
}) => {
  const core = coreMock.createStart();
  core.application.capabilities = {
    ...core.application.capabilities,
    contextEngine: { [uiPrivileges.write]: canWrite },
    ...(proposals && { proposals }),
  };
  return renderHook(useReviewItemsAccess, {
    wrapper: ({ children }) => (
      <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
    ),
  }).result.current;
};

describe('useReviewItemsAccess', () => {
  beforeEach(() => {
    jest.mocked(useMemoryEnabled).mockReturnValue(true);
  });

  it('lets a user who may decide proposed actions and write Context Engine resolve', () => {
    expect(accessWith({ proposals: { showProposals: true, decideProposals: true } })).toEqual({
      canShow: true,
      canResolve: true,
    });
  });

  it.each([
    ['may only see proposed actions', { proposals: { showProposals: true } }],
    [
      'may not write Context Engine',
      { proposals: { showProposals: true, decideProposals: true }, canWrite: false },
    ],
  ])('shows the review items to a user who %s, without resolving', (_, access) => {
    expect(accessWith(access)).toEqual({ canShow: true, canResolve: false });
  });

  it('shows nothing without proposed actions', () => {
    expect(accessWith({})).toEqual({ canShow: false, canResolve: false });
  });

  it('shows nothing while memory is off', () => {
    jest.mocked(useMemoryEnabled).mockReturnValue(false);

    expect(accessWith({ proposals: { showProposals: true, decideProposals: true } })).toEqual({
      canShow: false,
      canResolve: false,
    });
  });
});
