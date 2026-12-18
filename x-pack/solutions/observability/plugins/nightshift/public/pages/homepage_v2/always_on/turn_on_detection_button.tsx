/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButton, EuiToolTip } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import type { EnableDetection } from './use_enable_detection';

export const HOME_SECTION_IDS = {
  investigations: 'nightshiftHomeInvestigations',
  detections: 'nightshiftHomeDetections',
  automations: 'nightshiftHomeAutomations',
} as const;

export const TurnOnDetectionButton = ({
  detection: { isEnabling, disabledReason, recommendations, enable },
  label,
  testSubject,
}: {
  detection: EnableDetection;
  label: string;
  testSubject: string;
}): React.ReactElement => {
  const button = (
    <EuiButton
      size="s"
      fill
      iconType="radar"
      isLoading={isEnabling}
      isDisabled={Boolean(disabledReason) || recommendations.length === 0}
      onClick={enable}
      data-test-subj={testSubject}
      {...getEbtProps({
        action: NIGHTSHIFT_EBT_ACTIONS.ENABLE_DETECTION,
        element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2,
        detail: testSubject,
      })}
    >
      {label}
    </EuiButton>
  );
  return disabledReason ? <EuiToolTip content={disabledReason}>{button}</EuiToolTip> : button;
};
