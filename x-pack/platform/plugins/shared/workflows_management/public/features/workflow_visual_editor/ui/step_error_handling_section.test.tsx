/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { parseDocument } from 'yaml';
import { I18nProvider } from '@kbn/i18n-react';
import { StepErrorHandlingSection } from './step_error_handling_section';
import { parseStepFragment } from '../lib/parse_step_fragment';

const RETRYING =
  'name: n\ntype: console\non-failure:\n  retry:\n    max-attempts: 3\n    delay: 5s\n';

/** The section as the panel mounts it: the fragment lives in state and is parsed on every change. */
const Harness = ({
  onWrite,
  initial = RETRYING,
}: {
  onWrite: (fragment: string) => void;
  initial?: string;
}) => {
  const [fragment, setFragment] = useState(initial);
  return (
    <I18nProvider>
      <StepErrorHandlingSection
        fragment={fragment}
        onFailureValue={parseStepFragment(fragment).read(['on-failure'])}
        indent={2}
        onFragmentChange={(next) => {
          onWrite(next);
          setFragment(next);
        }}
      />
    </I18nProvider>
  );
};

const retryIn = (fragment: string): unknown =>
  (parseDocument(fragment).toJS() as { 'on-failure': { retry: unknown } })['on-failure'].retry;

const setup = (initial?: string) => {
  const onWrite = jest.fn();
  render(<Harness onWrite={onWrite} initial={initial} />);
  return {
    delay: screen.getByTestId('workflowStepConfigErrorDelay') as HTMLInputElement,
    condition: screen.getByTestId('workflowStepConfigErrorRetryCondition') as HTMLInputElement,
    maxAttempts: screen.getByTestId('workflowStepConfigErrorMaxAttempts') as HTMLInputElement,
    lastWritten: () => onWrite.mock.calls.at(-1)?.[0] as string,
    writes: () => onWrite.mock.calls.length,
  };
};

describe('StepErrorHandlingSection retry controls', () => {
  describe('Retry condition', () => {
    const CONDITION = '${{ error.details.status == 429 }}';

    it('is offered only while retry is on', () => {
      render(<Harness onWrite={jest.fn()} initial={'name: n\ntype: console\n'} />);

      expect(screen.queryByTestId('workflowStepConfigErrorRetryCondition')).not.toBeInTheDocument();
    });

    it('shows the condition the step already has', () => {
      const { condition } = setup(
        `name: n\ntype: console\non-failure:\n  retry:\n    max-attempts: 3\n    condition: "${CONDITION}"\n`
      );

      expect(condition).toHaveValue(CONDITION);
    });

    it('writes what is typed as the retry condition and keeps the other retry settings', () => {
      const { condition, lastWritten } = setup();

      fireEvent.change(condition, { target: { value: CONDITION } });

      expect(retryIn(lastWritten())).toEqual({
        'max-attempts': 3,
        delay: '5s',
        condition: CONDITION,
      });
    });

    it('stays when the max attempts or the delay change', () => {
      const { condition, maxAttempts, delay, lastWritten } = setup();

      fireEvent.change(condition, { target: { value: CONDITION } });
      fireEvent.change(maxAttempts, { target: { value: '5' } });
      fireEvent.change(delay, { target: { value: '30s' } });

      expect(retryIn(lastWritten())).toEqual({
        'max-attempts': 5,
        delay: '30s',
        condition: CONDITION,
      });
    });

    it('removes the key when it is cleared, and keeps the retry', () => {
      const { condition, lastWritten } = setup();

      fireEvent.change(condition, { target: { value: CONDITION } });
      fireEvent.change(condition, { target: { value: '  ' } });

      expect(retryIn(lastWritten())).toEqual({ 'max-attempts': 3, delay: '5s' });
    });
  });

  describe('Delay', () => {
    it('removes the delay when it is emptied: the retry then waits for nothing', () => {
      const { delay, lastWritten } = setup();

      fireEvent.change(delay, { target: { value: '' } });

      expect(delay).toHaveValue('');
      expect(retryIn(lastWritten())).toEqual({ 'max-attempts': 3 });
    });

    it('writes what is typed once it is a delay', () => {
      const { delay, lastWritten } = setup();

      fireEvent.change(delay, { target: { value: '' } });
      fireEvent.change(delay, { target: { value: '30s' } });

      expect(delay).toHaveValue('30s');
      expect(retryIn(lastWritten())).toEqual({ 'max-attempts': 3, delay: '30s' });
    });

    it.each(['1', '1.5s', '5 s', 'soon'])('does not write %p, which is not a duration', (text) => {
      const { delay, writes, lastWritten } = setup();

      fireEvent.change(delay, { target: { value: text } });

      expect(delay).toHaveValue(text);
      expect(delay).toBeInvalid();
      expect(writes()).toBe(0);
      expect(lastWritten()).toBeUndefined();
    });

    it('goes back to the stored delay when left with text that is not a duration', () => {
      const { delay } = setup();

      fireEvent.change(delay, { target: { value: '1.5s' } });
      fireEvent.blur(delay);

      expect(delay).toHaveValue('5s');
      expect(delay).toBeValid();
    });

    it('shows no delay when the retry has none, not the 5s the switch would write', () => {
      render(
        <I18nProvider>
          <StepErrorHandlingSection
            fragment={'name: n\ntype: console\non-failure:\n  retry:\n    max-attempts: 2\n'}
            onFailureValue={{ retry: { 'max-attempts': 2 } }}
            indent={2}
            onFragmentChange={jest.fn()}
          />
        </I18nProvider>
      );

      const delay = screen.getByTestId('workflowStepConfigErrorDelay');
      expect(delay).toHaveValue('');
      expect(delay).toHaveAttribute('placeholder', 'No delay');
    });
  });

  describe('Max attempts', () => {
    it('can be emptied while typing, without writing a count the user did not choose', () => {
      const { maxAttempts, writes } = setup();

      fireEvent.change(maxAttempts, { target: { value: '' } });

      expect(maxAttempts).toHaveValue(null);
      expect(writes()).toBe(0);
    });

    it('writes the count once it is one', () => {
      const { maxAttempts, lastWritten } = setup();

      fireEvent.change(maxAttempts, { target: { value: '' } });
      fireEvent.change(maxAttempts, { target: { value: '5' } });

      expect(maxAttempts).toHaveValue(5);
      expect(retryIn(lastWritten())).toEqual({ 'max-attempts': 5, delay: '5s' });
    });

    it('goes back to the stored count when left empty', () => {
      const { maxAttempts } = setup();

      fireEvent.change(maxAttempts, { target: { value: '' } });
      act(() => {
        fireEvent.blur(maxAttempts);
      });

      expect(maxAttempts).toHaveValue(3);
    });
  });
});
