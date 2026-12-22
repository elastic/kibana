/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';

import { WorkflowsReadPrivilegeRequired } from '.';
import { TestProviders } from '../../../../../common/mock';
import * as i18n from '../translations';

describe('WorkflowsReadPrivilegeRequired', () => {
  it('explains that listing workflows needs the Workflows read privilege', () => {
    render(
      <TestProviders>
        <WorkflowsReadPrivilegeRequired />
      </TestProviders>
    );

    expect(screen.getByTestId('workflowsReadPrivilegeRequired')).toBeInTheDocument();
    expect(screen.getByText(i18n.WORKFLOWS_READ_PRIVILEGE_REQUIRED_MESSAGE)).toBeInTheDocument();
  });
});
