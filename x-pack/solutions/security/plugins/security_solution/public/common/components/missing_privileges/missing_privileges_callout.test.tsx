/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { TestProviders } from '../../mock';
import { MissingPrivilegesCallOut } from './missing_privileges_callout';
import type { MissingPrivileges } from '../../hooks/use_missing_privileges';
import { useMissingPrivileges } from '../../hooks/use_missing_privileges';

jest.mock('../../hooks/use_missing_privileges');

const missingPrivileges: MissingPrivileges = {
  featurePrivileges: [['feature', ['read', 'write']]],
  indexPrivileges: [['index', ['read', 'write']]],
};

describe('MissingPrivilegesCallOut', () => {
  it('should show callout', () => {
    (useMissingPrivileges as jest.Mock).mockReturnValue({
      featurePrivileges: [['feature', ['read', 'write']]],
      indexPrivileges: [['index', ['read', 'write']]],
    });

    const { getByText } = render(
      <TestProviders>
        <MissingPrivilegesCallOut namespace="detections" missingPrivileges={missingPrivileges} />
      </TestProviders>
    );

    expect(getByText('Insufficient privileges')).toBeInTheDocument();
    expect(
      getByText(
        'You need the following privileges to fully access this functionality. Contact your administrator for further assistance.'
      )
    ).toBeInTheDocument();
  });

  it('keys the dismissal by missing index and feature privileges', () => {
    const { getByTestId } = render(
      <TestProviders>
        <MissingPrivilegesCallOut namespace="detections" missingPrivileges={missingPrivileges} />
      </TestProviders>
    );

    expect(
      getByTestId(
        'callout-missing-user-privileges-636df47fa7e6fb26466c7aac2d3df6a0439288dbf0b7b3cb6fe6a9b0ae7a9c4f'
      )
    ).toBeInTheDocument();
  });
});
