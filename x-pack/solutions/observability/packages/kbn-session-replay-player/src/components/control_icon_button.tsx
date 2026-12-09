/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import type { IconType } from '@elastic/eui';

interface ControlIconButtonProps {
  /** Names the button for assistive technology and fills its tooltip. */
  label: string;
  iconType: IconType;
  onClick: () => void;
  'data-test-subj': string;
}

/** A borderless icon button with a tooltip, the shape of every transport control. */
export const ControlIconButton = ({
  label,
  iconType,
  onClick,
  'data-test-subj': dataTestSubj,
}: ControlIconButtonProps) => (
  <EuiToolTip content={label} disableScreenReaderOutput>
    <EuiButtonIcon
      iconType={iconType}
      color="text"
      size="s"
      aria-label={label}
      onClick={onClick}
      data-test-subj={dataTestSubj}
    />
  </EuiToolTip>
);
