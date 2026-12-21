/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonEmpty, EuiPopover, EuiSelectable, EuiToolTip } from '@elastic/eui';
import type { EuiSelectableOption } from '@elastic/eui';
import { useBoolean } from '@kbn/react-hooks';
import { SPEED_LABEL, formatSpeedButtonLabel, formatSpeedOption } from '../translations';
import { PLAYBACK_SPEEDS } from './playback_speeds';

interface SpeedMenuProps {
  speed: number;
  onSpeedChange: (speed: number) => void;
}

/** The playback speed, with a menu to change it. */
export const SpeedMenu = ({ speed, onSpeedChange }: SpeedMenuProps) => {
  const [isOpen, { off: close, toggle }] = useBoolean(false);

  const options: EuiSelectableOption[] = PLAYBACK_SPEEDS.map((value) => ({
    key: String(value),
    label: formatSpeedOption(value),
    checked: value === speed ? 'on' : undefined,
    'data-test-subj': `sessionReplaySpeedOption-${value}`,
  }));

  return (
    <EuiPopover
      aria-label={SPEED_LABEL}
      isOpen={isOpen}
      closePopover={close}
      panelPaddingSize="none"
      anchorPosition="upRight"
      button={
        <EuiToolTip content={SPEED_LABEL} disableScreenReaderOutput>
          <EuiButtonEmpty
            size="s"
            color="text"
            aria-label={formatSpeedButtonLabel(speed)}
            aria-haspopup="listbox"
            aria-expanded={isOpen}
            onClick={toggle}
            data-test-subj="sessionReplaySpeed"
          >
            {formatSpeedOption(speed)}
          </EuiButtonEmpty>
        </EuiToolTip>
      }
    >
      <EuiSelectable
        aria-label={SPEED_LABEL}
        singleSelection="always"
        options={options}
        listProps={{ onFocusBadge: false }}
        onChange={(_options, _event, changed) => {
          if (changed?.key) {
            onSpeedChange(Number(changed.key));
            close();
          }
        }}
      >
        {(list) => list}
      </EuiSelectable>
    </EuiPopover>
  );
};
