/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import { renderWithHomeContext } from '../test_utils';
import { IntegratedHomeHeader } from './integrated_home_header';

jest.mock('./integrated_connection_details', () => ({
  IntegratedConnectionDetails: () => <div data-test-subj="elasticsearchHomeConnectionDetails" />,
}));

describe('IntegratedHomeHeader', () => {
  it('shows the agent logos after the prompt button', () => {
    renderWithHomeContext(<IntegratedHomeHeader />);

    const promptButton = screen.getByTestId('elasticsearchHomeHeaderPromptAgentButton');
    const anthropicIcon = screen.getByTestId('elasticsearchHomeHeaderAnthropicIcon');
    const cursorIcon = screen.getByTestId('elasticsearchHomeHeaderCursorIcon');
    const openAIIcon = screen.getByTestId('elasticsearchHomeHeaderOpenAIIcon');

    expect(promptButton.compareDocumentPosition(anthropicIcon)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(anthropicIcon.compareDocumentPosition(cursorIcon)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(cursorIcon.compareDocumentPosition(openAIIcon)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(anthropicIcon).toHaveAttribute('color', 'subdued');
    expect(cursorIcon).toHaveAttribute('color', 'subdued');
    expect(openAIIcon).toHaveAttribute('color', 'subdued');
  });
});
