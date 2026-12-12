/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FocusHandover, useFocusHandover, type FocusHandoverLink } from './use_focus_handover';

const Control = ({ name, link }: { name: string; link?: FocusHandoverLink }) => {
  const { ref, requestHandover } = useFocusHandover<HTMLButtonElement>(link);

  return (
    <button type="button" ref={ref} onClick={requestHandover}>
      {name}
    </button>
  );
};

const getControl = (name: string) => screen.getByRole('button', { name });

describe('useFocusHandover', () => {
  let handover: FocusHandover;

  beforeEach(() => {
    handover = new FocusHandover();
  });

  it('should focus the linked control that mounts after a handover is requested', async () => {
    const { rerender } = render(
      <Control key="first" name="First" link={{ handover, isShown: true }} />
    );

    await userEvent.click(getControl('First'));
    rerender(<Control key="second" name="Second" link={{ handover, isShown: true }} />);

    expect(getControl('Second')).toHaveFocus();
  });

  it('should focus a mounted linked control only once it is shown', async () => {
    const renderControls = ({
      isFirstMounted,
      isSecondShown,
    }: {
      isFirstMounted: boolean;
      isSecondShown: boolean;
    }) => (
      <>
        {isFirstMounted && <Control name="First" link={{ handover, isShown: true }} />}
        <Control name="Second" link={{ handover, isShown: isSecondShown }} />
      </>
    );
    const { rerender } = render(renderControls({ isFirstMounted: true, isSecondShown: false }));

    await userEvent.click(getControl('First'));
    rerender(renderControls({ isFirstMounted: false, isSecondShown: false }));

    expect(getControl('Second')).not.toHaveFocus();

    rerender(renderControls({ isFirstMounted: false, isSecondShown: true }));

    expect(getControl('Second')).toHaveFocus();
  });

  it('should not focus the control that requested the handover', async () => {
    const renderControls = (isFirstShown: boolean) => (
      <>
        <Control name="First" link={{ handover, isShown: isFirstShown }} />
        <input aria-label="Other" />
      </>
    );
    const { rerender } = render(renderControls(true));

    await userEvent.click(getControl('First'));
    screen.getByRole('textbox', { name: 'Other' }).focus();
    rerender(renderControls(false));
    rerender(renderControls(true));

    expect(screen.getByRole('textbox', { name: 'Other' })).toHaveFocus();
  });

  it('should hand focus over only once per request', async () => {
    const { rerender } = render(
      <Control key="first" name="First" link={{ handover, isShown: true }} />
    );

    await userEvent.click(getControl('First'));
    rerender(<Control key="second" name="Second" link={{ handover, isShown: true }} />);
    getControl('Second').blur();
    rerender(<Control key="third" name="Third" link={{ handover, isShown: true }} />);

    expect(getControl('Third')).not.toHaveFocus();
  });

  it('should not take focus on mount without a request', () => {
    render(<Control name="First" link={{ handover, isShown: true }} />);

    expect(getControl('First')).not.toHaveFocus();
  });

  it('should not hand focus over between controls that are not linked', async () => {
    const { rerender } = render(<Control key="first" name="First" />);

    await userEvent.click(getControl('First'));
    rerender(<Control key="second" name="Second" />);

    expect(getControl('Second')).not.toHaveFocus();
  });
});
