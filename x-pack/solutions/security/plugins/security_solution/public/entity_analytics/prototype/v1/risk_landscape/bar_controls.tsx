/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiPopover,
  EuiPopoverTitle,
  EuiText,
  EuiTitle,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';

const KEYBOARD_SHORTCUTS = 'Keyboard shortcuts';
const INVESTIGATE_IN_TIMELINE = 'Investigate in timeline';

/** What the panel lists. The keys are not wired up yet. */
const SHORTCUTS: Array<{ label: string; key: string }> = [
  { label: 'Open search', key: 'S' },
  { label: 'Display options', key: 'D' },
  { label: 'Zoom in', key: '+' },
  { label: 'Zoom out', key: '-' },
  { label: 'Fit to screen', key: '0' },
  { label: 'Center graph', key: 'C' },
  { label: 'Full screen', key: 'F' },
];

/** The keyboard button of the bar: a panel above it, as the Layers one, listing the shortcuts. */
export const KeyboardShortcutsButton: React.FC = () => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <EuiPopover
      aria-label={KEYBOARD_SHORTCUTS}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="upCenter"
      panelPaddingSize="none"
      button={
        <EuiToolTip content={KEYBOARD_SHORTCUTS} disableScreenReaderOutput>
          <EuiButtonIcon
            iconType="keyboard"
            aria-label={KEYBOARD_SHORTCUTS}
            size="s"
            color="text"
            display={isOpen ? 'base' : 'empty'}
            data-test-subj="eaSpotlightKeyboardShortcuts"
            onClick={() => setIsOpen((prev) => !prev)}
          />
        </EuiToolTip>
      }
    >
      <div css={{ width: 280 }} data-test-subj="eaSpotlightKeyboardShortcutsPanel">
        <EuiPopoverTitle paddingSize="m">
          <EuiFlexGroup
            gutterSize="s"
            alignItems="center"
            justifyContent="spaceBetween"
            responsive={false}
          >
            <EuiTitle size="xxs">
              <h3>{KEYBOARD_SHORTCUTS}</h3>
            </EuiTitle>
            <EuiButtonIcon
              iconType="cross"
              color="text"
              aria-label="Close"
              onClick={() => setIsOpen(false)}
              data-test-subj="eaSpotlightKeyboardShortcutsClose"
            />
          </EuiFlexGroup>
        </EuiPopoverTitle>
        <EuiFlexGroup direction="column" gutterSize="s" css={{ padding: euiTheme.size.base }}>
          {SHORTCUTS.map(({ label, key }) => (
            <EuiFlexItem key={label} grow={false}>
              <EuiFlexGroup
                gutterSize="s"
                alignItems="center"
                justifyContent="spaceBetween"
                responsive={false}
              >
                <EuiText size="s">{label}</EuiText>
                <EuiBadge color="hollow">{key}</EuiBadge>
              </EuiFlexGroup>
            </EuiFlexItem>
          ))}
        </EuiFlexGroup>
      </div>
    </EuiPopover>
  );
};

/** The Timeline button of the bar. It does nothing yet. */
export const InvestigateInTimelineButton: React.FC = () => (
  <EuiToolTip content={INVESTIGATE_IN_TIMELINE} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType="timeline"
      aria-label={INVESTIGATE_IN_TIMELINE}
      size="s"
      color="text"
      data-test-subj="eaSpotlightInvestigateInTimeline"
    />
  </EuiToolTip>
);
