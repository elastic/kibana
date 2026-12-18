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

  it('lists what the sample app includes', () => {
    renderWithHomeContext(<Intro />);

    expect(screen.getByText('Quick setup')).toBeInTheDocument();
    expect(screen.getByText('Example queries')).toBeInTheDocument();
    expect(screen.getByText('Customizable')).toBeInTheDocument();
    expect(
      screen.getByText('Clone the repository, add your credentials, and start a demo.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Try semantic, hybrid, multimodal, and retrieval-augmented queries.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Point the demos at your own data instead of the sample set.')
    ).toBeInTheDocument();
  });

  it('shows the sample app screenshot', () => {
    renderWithHomeContext(<Intro />);

    expect(screen.getByTestId('elasticsearchHomeReferenceAppScreenshot')).toHaveAttribute(
      'alt',
      'The Met Collection sample app showing image similarity results, including Sunset at Sea'
    );
    expect(screen.queryByText('Screenshot coming soon')).not.toBeInTheDocument();
  });
});
