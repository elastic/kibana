/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { CONTEXT_ENGINE_UI_EBT } from '../../../../../common/telemetry';
import { SetupWizardStepLayout } from './setup_wizard_step_layout';
import { createTestLayoutControls, createTestStep, renderWithServices } from './test_utils';
import type { SetupWizardStepLayoutControls } from './types';

type LayoutProps = React.ComponentProps<typeof SetupWizardStepLayout>;

const step = createTestStep({ id: 'a' });

const renderLayout = ({
  controls,
  ...props
}: Partial<Omit<LayoutProps, keyof SetupWizardStepLayoutControls>> & {
  controls?: Partial<SetupWizardStepLayoutControls>;
} = {}) => {
  const layout = createTestLayoutControls(controls?.step ?? step, controls);
  renderWithServices(
    <SetupWizardStepLayout {...layout} {...props}>
      <div data-test-subj="stepBody" />
    </SetupWizardStepLayout>
  );
  return layout;
};

const { setupWizard: ebtAction } = CONTEXT_ENGINE_UI_EBT.action;

describe('SetupWizardStepLayout', () => {
  it('shows the step heading, description, docs link and body', () => {
    renderLayout();

    expect(screen.getByRole('heading', { name: 'Title a' })).toBeInTheDocument();
    expect(screen.getByText(/Description a/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Docs a/ })).toBeInTheDocument();
    expect(screen.getByTestId('stepBody')).toBeInTheDocument();
  });

  it('does not announce changes inside the step body as a live region', () => {
    renderLayout();

    expect(screen.getByTestId('contextSetupWizardPanel-a').querySelector('[aria-live]')).toBeNull();
  });

  it('shows the Optional badge only on an optional step', () => {
    renderLayout({ controls: { step: createTestStep({ id: 'opt', isOptional: true }) } });

    expect(screen.getByTestId('contextSetupWizardOptionalBadge')).toHaveTextContent('Optional');
  });

  it('has no Optional badge on a required step', () => {
    renderLayout();

    expect(screen.queryByTestId('contextSetupWizardOptionalBadge')).not.toBeInTheDocument();
  });

  it('shows the title it is given instead of the step title', () => {
    renderLayout({ title: 'Set up my-ai-index' });

    expect(screen.getByRole('heading', { name: 'Set up my-ai-index' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Title a' })).not.toBeInTheDocument();
  });

  it('has no Back button on the first step', () => {
    renderLayout({ controls: { isFirstStep: true } });

    expect(screen.queryByTestId('contextSetupWizardBack')).not.toBeInTheDocument();
  });

  it('tells which step each click came from', () => {
    renderLayout();

    ['Exit', 'Back', 'Continue'].forEach((name) => {
      expect(screen.getByTestId(`contextSetupWizard${name}`)).toHaveAttribute(
        'data-ebt-detail',
        'a'
      );
    });
    expect(screen.getByRole('link', { name: /Docs a/ })).toHaveAttribute('data-ebt-detail', 'a');
    expect(screen.getByTestId('contextSetupWizardBack')).toHaveAttribute(
      'data-ebt-action',
      ebtAction.BACK
    );
  });

  it.each([
    ['a step without changes', false, false, 'Continue', ebtAction.CONTINUE],
    ['a step with changes', false, true, 'Continue', ebtAction.SAVE_AND_CONTINUE],
    ['the last step without changes', true, false, 'Finish setup', ebtAction.FINISH],
    ['the last step with changes', true, true, 'Finish setup', ebtAction.SAVE_AND_FINISH],
  ])(
    'shows one primary button on %s, and tracks its click',
    (_label, isLastStep, hasChanges, label, action) => {
      renderLayout({ controls: { isLastStep }, hasChanges });

      const button = screen.getByTestId('contextSetupWizardContinue');
      expect(button).toHaveTextContent(label);
      expect(button).toHaveAttribute('data-ebt-action', action);
      expect(screen.queryByTestId('contextSetupWizardSkip')).not.toBeInTheDocument();
    }
  );

  it.each([
    ['a required step', {}],
    ['an intro step', { step: createTestStep({ id: 'intro', isIntro: true }) }],
    ['an optional step', { step: createTestStep({ id: 'opt', isOptional: true }) }],
  ])('Continue on %s without changes works and saves nothing', (_label, controls) => {
    const onSave = jest.fn();
    const { onContinue } = renderLayout({ controls, onSave });

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    expect(onContinue).toHaveBeenCalledWith(undefined);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Continue with changes saves them', () => {
    const onSave = jest.fn();
    const { onContinue } = renderLayout({ hasChanges: true, onSave });

    fireEvent.click(screen.getByTestId('contextSetupWizardContinue'));

    expect(onContinue).toHaveBeenCalledWith(onSave);
  });

  it.each([
    { label: 'changes that can be saved', hasChanges: true, canContinue: true, isEnabled: true },
    {
      label: 'changes that cannot be saved',
      hasChanges: true,
      canContinue: false,
      isEnabled: false,
    },
    { label: 'no changes', hasChanges: false, canContinue: false, isEnabled: true },
  ])('Continue with $label: enabled is $isEnabled', ({ hasChanges, canContinue, isEnabled }) => {
    renderLayout({ hasChanges, canContinue });

    expect(screen.getByTestId('contextSetupWizardContinue').hasAttribute('disabled')).toBe(
      !isEnabled
    );
  });

  it('uses the step label for Continue when given, also on the last step', () => {
    renderLayout({ controls: { isLastStep: true }, continueLabel: 'Save and go' });

    expect(screen.getByTestId('contextSetupWizardContinue')).toHaveTextContent('Save and go');
  });

  it('shows the step description from the step when given, next to the docs link', () => {
    renderLayout({ description: 'Already set up.' });

    expect(screen.getByText(/Already set up\./)).toBeInTheDocument();
    expect(screen.queryByText(step.texts.description)).toBeNull();
  });

  it('calls Back and Exit', () => {
    const { onBack, onExit } = renderLayout();

    fireEvent.click(screen.getByTestId('contextSetupWizardBack'));
    fireEvent.click(screen.getByTestId('contextSetupWizardExit'));

    expect(onBack).toHaveBeenCalled();
    expect(onExit).toHaveBeenCalled();
  });
});
