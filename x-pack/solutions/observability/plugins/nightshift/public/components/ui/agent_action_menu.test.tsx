/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentActionMenu } from './agent_action_menu';

const renderMenu = (onTalk?: () => void) => {
  const onCopy = jest.fn();
  render(
    <AgentActionMenu
      button={(toggle) => (
        <button type="button" data-test-subj="magic" onClick={toggle}>
          Magic
        </button>
      )}
      onTalk={onTalk}
      onCopy={onCopy}
    />
  );
  fireEvent.click(screen.getByTestId('magic'));
  return { onCopy };
};

describe('AgentActionMenu', () => {
  it('offers Talk and Copy, and Talk runs the draft', () => {
    const onTalk = jest.fn();
    const { onCopy } = renderMenu(onTalk);
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(onTalk).toHaveBeenCalledTimes(1);
    expect(onCopy).not.toHaveBeenCalled();
  });

  it('copies without Agent Builder, where Talk is disabled', () => {
    const { onCopy } = renderMenu(undefined);
    expect(screen.getByTestId('nightshiftAgentAction-talk')).toBeDisabled();
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-copy'));
    expect(onCopy).toHaveBeenCalledTimes(1);
  });
});
