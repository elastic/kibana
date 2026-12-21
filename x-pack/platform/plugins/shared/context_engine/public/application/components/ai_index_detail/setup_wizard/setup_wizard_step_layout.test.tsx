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
    renderLayout({ controls: { isDone: true } });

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
    ['a step that is not done', {}, {}, 'Skip', 'Skip', ebtAction.SKIP],
    [
      'the last step that is not done',
      { isLastStep: true },
      {},
      'Skip',
      'Skip and finish',
      ebtAction.SKIP_AND_FINISH,
    ],
    ['a done step', { isDone: true }, {}, 'Continue', 'Continue', ebtAction.CONTINUE],
    [
      'the last done step',
      { isLastStep: true, isDone: true },
      {},
      'Continue',
      'Finish setup',
      ebtAction.FINISH,
    ],
    [
      'a step with changes',
      {},
      { hasChanges: true },
      'Continue',
      'Continue',
      ebtAction.SAVE_AND_CONTINUE,
    ],
    [
      'the last step with changes',
      { isLastStep: true },
      { hasChanges: true },
      'Continue',
      'Finish setup',
      ebtAction.SAVE_AND_FINISH,
    ],
    [
      'an intro step',
      { step: createTestStep({ id: 'intro', isIntro: true }) },
      {},
      'Continue',
      'Continue',
      ebtAction.CONTINUE,
    ],
    [
      'a step that cannot tell when it is done',
      {},
      { canBeDone: false },
      'Continue',
      'Continue',
      ebtAction.CONTINUE,
    ],
  ])(
    'shows one primary button on %s, and tracks its click',
    (_label, controls, props, kind, label, action) => {
      renderLayout({ controls, ...props });

      const button = screen.getByTestId(`contextSetupWizard${kind}`);
      expect(button).toHaveTextContent(label);
      expect(button).toHaveAttribute('data-ebt-action', action);
      expect(
        screen.queryByTestId(`contextSetupWizard${kind === 'Skip' ? 'Continue' : 'Skip'}`)
      ).not.toBeInTheDocument();
    }
  );

  it.each([
    ['a required step', {}],
    ['an optional step', { step: createTestStep({ id: 'opt', isOptional: true }) }],
  ])('Skip on %s moves on and saves nothing', (_label, controls) => {
    const onSave = jest.fn();
    const { onContinue } = renderLayout({ controls, onSave });

    fireEvent.click(screen.getByTestId('contextSetupWizardSkip'));

    expect(onContinue).toHaveBeenCalledWith(undefined);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Continue on a done step without changes moves on and saves nothing', () => {
    const onSave = jest.fn();
    const { onContinue } = renderLayout({ controls: { isDone: true }, onSave });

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
  ])('Continue with $label: enabled is $isEnabled', ({ hasChanges, canContinue, isEnabled }) => {
    renderLayout({ hasChanges, canContinue });

    expect(screen.getByTestId('contextSetupWizardContinue').hasAttribute('disabled')).toBe(
      !isEnabled
    );
  });

  it('Skip stays enabled when the step has nothing that can be saved', () => {
    renderLayout({ canContinue: false });

    expect(screen.getByTestId('contextSetupWizardSkip')).toBeEnabled();
  });

  it('uses the step label for Continue when given, also on the last step', () => {
    renderLayout({ controls: { isLastStep: true, isDone: true }, continueLabel: 'Save and go' });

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
