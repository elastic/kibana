/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useHoverOrFocus } from './use_hover_or_focus';

const Probe = () => {
  const { isActive, handlers } = useHoverOrFocus();
  return (
    <div data-test-subj="probe" data-active={String(isActive)} {...handlers}>
      <button type="button">inside</button>
    </div>
  );
};

// Only the focus-visible check is faked, so the other selector matching keeps working.
const mockFocusVisible = (value: boolean) => {
  const { matches } = Element.prototype;
  jest.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector: string
  ) {
    return selector === ':focus-visible' ? value : matches.call(this, selector);
  });
};

describe('useHoverOrFocus', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is active while hovered', () => {
    render(<Probe />);
    const probe = screen.getByTestId('probe');

    fireEvent.mouseEnter(probe);
    expect(probe).toHaveAttribute('data-active', 'true');

    fireEvent.mouseLeave(probe);
    expect(probe).toHaveAttribute('data-active', 'false');
  });

  it('is active while keyboard focus is inside, and not after it leaves', () => {
    mockFocusVisible(true);
    render(<Probe />);
    const probe = screen.getByTestId('probe');

    fireEvent.focus(screen.getByRole('button'));
    expect(probe).toHaveAttribute('data-active', 'true');

    fireEvent.blur(screen.getByRole('button'), { relatedTarget: document.body });
    expect(probe).toHaveAttribute('data-active', 'false');
  });

  it('ignores focus that comes from a mouse click', () => {
    mockFocusVisible(false);
    render(<Probe />);
    const probe = screen.getByTestId('probe');

    fireEvent.focus(screen.getByRole('button'));
    expect(probe).toHaveAttribute('data-active', 'false');
  });
});
