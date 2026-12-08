/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithHomeContext } from '../../../test_utils';
import { REFERENCE_APP_REPO_URL } from '../../constants';
import { Intro } from './intro';

describe('Intro', () => {
  it('opens the reference app prompt in the agent prompt modal', () => {
    renderWithHomeContext(<Intro />);

    expect(
      screen.queryByTestId('elasticsearchHomeReferenceAppPromptModal')
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('elasticsearchHomeReferenceAppPromptAgentButton'));

    expect(screen.getByTestId('elasticsearchHomeReferenceAppPromptModalCode')).toHaveTextContent(
      REFERENCE_APP_REPO_URL
    );
    expect(screen.getByTestId('elasticsearchHomeReferenceAppPromptModalCode')).toHaveTextContent(
      'npx skills add elastic/agent-skills'
    );
  });
});
