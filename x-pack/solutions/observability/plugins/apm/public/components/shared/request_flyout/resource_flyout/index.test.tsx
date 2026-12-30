/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { renderInRequestFlyout } from '../test_utils';
import { RequestFlyoutResourceFlyout } from '.';

const mockLevel = jest.fn();

jest.mock('../request_flyout_level', () => ({
  RequestFlyoutLevel: (props: { session: string; childSession: string }) => {
    mockLevel(props);
    return <div data-test-subj="requestFlyoutResourceFlyout" />;
  },
}));

describe('RequestFlyoutResourceFlyout', () => {
  beforeEach(() => {
    mockLevel.mockClear();
  });

  it('inherits the edge session and starts a session for its own children', () => {
    renderInRequestFlyout(
      <RequestFlyoutResourceFlyout
        resource="postgresql"
        historyKey={Symbol('test')}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByTestId('requestFlyoutResourceFlyout')).toBeInTheDocument();
    expect(mockLevel).toHaveBeenCalledWith(
      expect.objectContaining({ session: 'inherit', childSession: 'start', size: 'fill' })
    );
  });

  it('starts a session when the edge flyout is already the child of a group flyout', () => {
    renderInRequestFlyout(
      <RequestFlyoutResourceFlyout
        resource="postgresql"
        historyKey={Symbol('test')}
        onClose={jest.fn()}
        session="start"
      />
    );

    expect(mockLevel).toHaveBeenCalledWith(
      expect.objectContaining({ session: 'start', childSession: 'inherit', size: 'm' })
    );
  });
});
