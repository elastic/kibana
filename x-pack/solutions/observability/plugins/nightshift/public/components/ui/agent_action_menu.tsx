/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiContextMenuItem,
  EuiContextMenuPanel,
  EuiPopover,
  EuiWrappingPopover,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../common/ebt_constants';

export const talkLabel = i18n.translate('xpack.nightshift.agentAction.talk', {
  defaultMessage: 'Talk to Nightshift',
});
export const copyLabel = i18n.translate('xpack.nightshift.agentAction.copy', {
  defaultMessage: 'Copy instructions to local harness',
});
const unavailableTooltip = i18n.translate('xpack.nightshift.agentAction.unavailable', {
  defaultMessage: 'Agent Builder is not available here',
});

const talkEbt = getEbtProps({
  action: NIGHTSHIFT_EBT_ACTIONS.AGENT_ACTION_TALK,
  element: NIGHTSHIFT_EBT_ELEMENTS.AGENT_ACTION_MENU,
});
const copyEbt = getEbtProps({
  action: NIGHTSHIFT_EBT_ACTIONS.AGENT_ACTION_COPY,
  element: NIGHTSHIFT_EBT_ELEMENTS.AGENT_ACTION_MENU,
});

/** What the two options do. `onTalk` is absent without Agent Builder: Talk shows disabled. */
export interface AgentHandlers {
  onTalk?: () => void;
  onCopy: () => void;
}

export interface AgentActionMenuProps {
  /** The caller's own button, so each site keeps its look. `toggle` opens the menu. */
  button: (toggle: () => void) => React.ReactElement;
  /** Opens the Nightshift agent with the draft. Undefined when Agent Builder is not available. */
  onTalk?: () => void;
  onCopy: () => void;
}

const popoverLabel = i18n.translate('xpack.nightshift.agentAction.popoverLabel', {
  defaultMessage: 'Ask Nightshift',
});

const AgentMenuPanel = ({
  onTalk,
  onCopy,
  run,
}: AgentHandlers & { run: (action: (() => void) | undefined) => () => void }) => (
  <EuiContextMenuPanel
    items={[
      <EuiContextMenuItem
        key="talk"
        icon="productAgent"
        disabled={!onTalk}
        toolTipContent={onTalk ? undefined : unavailableTooltip}
        onClick={run(onTalk)}
        data-test-subj="nightshiftAgentAction-talk"
        {...talkEbt}
      >
        {talkLabel}
      </EuiContextMenuItem>,
      <EuiContextMenuItem
        key="copy"
        icon="copy"
        onClick={run(onCopy)}
        data-test-subj="nightshiftAgentAction-copy"
        {...copyEbt}
      >
        {copyLabel}
      </EuiContextMenuItem>,
    ]}
  />
);

/**
 * The same menu, anchored to a button the caller does not render itself (the flyout footer's own
 * button): `anchor` is that button, and the menu closes after an option or an outside click.
 */
export const AgentActionPopover = ({
  anchor,
  onClose,
  onTalk,
  onCopy,
}: AgentHandlers & { anchor: HTMLElement; onClose: () => void }) => (
  <EuiWrappingPopover
    button={anchor}
    isOpen
    closePopover={onClose}
    panelPaddingSize="none"
    anchorPosition="upRight"
    aria-label={popoverLabel}
    data-test-subj="nightshiftAgentActionPopover"
  >
    <AgentMenuPanel
      onTalk={onTalk}
      onCopy={onCopy}
      run={(action) => () => {
        onClose();
        action?.();
      }}
    />
  </EuiWrappingPopover>
);

/** The two things a magic button does: talk to the agent here, or take the task to a local one. */
export const AgentActionMenu = ({ button, onTalk, onCopy }: AgentActionMenuProps) => {
  const [open, setOpen] = useState(false);
  const run = (action: (() => void) | undefined) => () => {
    setOpen(false);
    action?.();
  };
  return (
    <EuiPopover
      button={button(() => setOpen((value) => !value))}
      isOpen={open}
      closePopover={() => setOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downLeft"
      aria-label={popoverLabel}
      data-test-subj="nightshiftAgentActionPopover"
    >
      <AgentMenuPanel onTalk={onTalk} onCopy={onCopy} run={run} />
    </EuiPopover>
  );
};
