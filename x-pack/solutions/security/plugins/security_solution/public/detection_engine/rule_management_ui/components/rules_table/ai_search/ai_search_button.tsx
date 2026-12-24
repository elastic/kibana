/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import * as i18n from './translations';

interface AiSearchButtonProps {
  isOn: boolean;
  onToggle: () => void;
}

export const AiSearchButton = ({ isOn, onToggle }: AiSearchButtonProps) => (
  <EuiToolTip content={isOn ? i18n.AI_SEARCH_ON_TOOLTIP : i18n.AI_SEARCH_OFF_TOOLTIP}>
    <EuiButtonIcon
      iconType="sparkles"
      aria-label={i18n.AI_SEARCH_BUTTON}
      isSelected={isOn}
      display={isOn ? 'fill' : 'empty'}
      color={isOn ? 'primary' : 'text'}
      onClick={onToggle}
      data-test-subj="rulesAiSearchButton"
    />
  </EuiToolTip>
);
