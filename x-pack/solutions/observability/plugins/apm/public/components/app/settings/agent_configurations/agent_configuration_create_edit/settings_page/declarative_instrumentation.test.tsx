/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DeclarativeInstrumentation } from './declarative_instrumentation';
import { parseSelectors, parseTargets, isScopedReference } from './instrumentation_targets';

describe('EDOT Python declarative instrumentation', () => {
  const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('defaults to CALL without capturing data or sending a span kind', () => {
    const onChange = jest.fn();
    render(<DeclarativeInstrumentation onChange={onChange} />);
    click('Add target');
    change('Target reference', 'app:checkout');
    click('Apply target');
    expect(onChange).toHaveBeenCalledWith('{"app:checkout":{"events":["CALL"]}}');
  });

  it('keeps targets with no supported events disabled when editing', () => {
    const onChange = jest.fn();
    render(
      <DeclarativeInstrumentation
        value='{"app:checkout":{"events":["FUTURE"]}}'
        onChange={onChange}
      />
    );
    expect(screen.getByText('Disabled')).toBeInTheDocument();
    click('Edit app:checkout');
    expect(screen.getByLabelText(/CALL/)).not.toBeChecked();
    expect(screen.getByLabelText(/RETURN/)).not.toBeChecked();
    click('Apply target');
    expect(onChange).toHaveBeenCalledWith('{"app:checkout":{"events":["FUTURE"]}}');
  });

  it('creates a case-sensitive method pattern with mixed selectors', () => {
    const onChange = jest.fn();
    render(<DeclarativeInstrumentation onChange={onChange} />);
    click('Add target');
    change('Target reference', 'app:OrderService.checkout_*');
    change('Arguments to capture', 'item_count, 0');
    change('Span kind', 'CLIENT');
    fireEvent.click(screen.getByLabelText(/RETURN/));
    click('Apply target');
    expect(JSON.parse(onChange.mock.calls[0][0])).toEqual({
      'app:OrderService.checkout_*': {
        events: ['CALL', 'RETURN'],
        capture_args: ['item_count', 0],
        span_kind: 'CLIENT',
      },
    });
  });

  it('prevents duplicates and invalid selectors, and omits arguments for RETURN alone', () => {
    const onChange = jest.fn();
    render(
      <DeclarativeInstrumentation
        value='{"app:checkout":{"events":["CALL"],"future":1},"app:other":{}}'
        onChange={onChange}
      />
    );
    click('Edit app:checkout');
    change('Target reference', 'app:other');
    expect(screen.getByRole('button', { name: 'Apply target' })).toBeDisabled();
    change('Target reference', 'app:Checkout');
    change('Arguments to capture', '*, 0');
    expect(screen.getByRole('button', { name: 'Apply target' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/CALL/));
    fireEvent.click(screen.getByLabelText(/RETURN/));
    click('Apply target');
    expect(JSON.parse(onChange.mock.calls[0][0])).toEqual({
      'app:Checkout': { events: ['RETURN'], future: 1 },
      'app:other': {},
    });
  });

  it('distinguishes removing the last target, restoring local settings and disabling all', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <DeclarativeInstrumentation value='{"app:checkout":{}}' onChange={onChange} />
    );
    click('Remove app:checkout');
    expect(onChange).toHaveBeenLastCalledWith('{}');
    rerender(<DeclarativeInstrumentation value="{}" onChange={onChange} />);
    click('Use local settings');
    expect(onChange).toHaveBeenLastCalledWith('');
    rerender(<DeclarativeInstrumentation onChange={onChange} />);
    click('Disable all targets');
    expect(onChange).toHaveBeenLastCalledWith('{}');
  });

  it.each(['*', '*:*', 'app:*', 'app:*.checkout', 'app:', 'app:Class.'])(
    'rejects %s',
    (reference) => {
      expect(isScopedReference(reference)).toBe(false);
    }
  );
  it.each(['-1', '1.5', '*, 0', 'name,'])('rejects selector list %s', (input) => {
    expect(parseSelectors(input)).toBeUndefined();
  });
  it('accepts a wildcard alone', () => expect(parseSelectors('*')).toEqual(['*']));
  it.each(['bad', '[]', 'null', '{"app:checkout":{"span_kind":"client"}}'])(
    'does not silently clear invalid input %s',
    (value) => {
      expect(parseTargets(value)).toBeUndefined();
    }
  );
});
