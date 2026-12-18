/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { I18nProvider } from '@kbn/i18n-react';
import { SectionAiPromptModal } from './section_ai_prompt_modal';

const renderModal = (props: Partial<React.ComponentProps<typeof SectionAiPromptModal>> = {}) => {
  const onCancel = jest.fn();
  const onSubmit = jest.fn();
  render(
    <I18nProvider>
      <SectionAiPromptModal
        sectionName="enrich_alert"
        onCancel={onCancel}
        onSubmit={onSubmit}
        {...props}
      />
    </I18nProvider>
  );
  return { onCancel, onSubmit };
};

const type = (value: string) =>
  fireEvent.change(screen.getByTestId('workflowSectionAiPromptInput'), { target: { value } });

describe('SectionAiPromptModal', () => {
  it('names the section', () => {
    renderModal();
    expect(screen.getByText('Create the steps of enrich_alert with AI')).toBeInTheDocument();
  });

  it('keeps Create with AI off until there is a prompt', () => {
    renderModal();
    expect(screen.getByTestId('workflowSectionAiPromptSubmit')).toBeDisabled();
    type('  ');
    expect(screen.getByTestId('workflowSectionAiPromptSubmit')).toBeDisabled();
    type('Pull the alerts.');
    expect(screen.getByTestId('workflowSectionAiPromptSubmit')).toBeEnabled();
  });

  it('hands over the trimmed prompt, saved as the description by default', () => {
    const { onSubmit } = renderModal();
    type('  Pull the alerts.  ');

    fireEvent.click(screen.getByTestId('workflowSectionAiPromptSubmit'));

    expect(onSubmit).toHaveBeenCalledWith({ prompt: 'Pull the alerts.', saveAsDescription: true });
  });

  it('hands over that the prompt is not to be saved when the box is cleared', () => {
    const { onSubmit } = renderModal();
    type('Pull the alerts.');
    fireEvent.click(screen.getByTestId('workflowSectionAiPromptSaveAsDescription'));

    fireEvent.click(screen.getByTestId('workflowSectionAiPromptSubmit'));

    expect(onSubmit).toHaveBeenCalledWith({
      prompt: 'Pull the alerts.',
      saveAsDescription: false,
    });
  });

  it('cancels without submitting', () => {
    const { onCancel, onSubmit } = renderModal();
    type('Pull the alerts.');

    fireEvent.click(screen.getByTestId('workflowSectionAiPromptCancel'));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
