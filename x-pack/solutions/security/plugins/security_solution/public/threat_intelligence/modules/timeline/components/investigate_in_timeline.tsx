/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, type VFC } from 'react';
import { EuiButtonIcon, EuiContextMenuItem, EuiToolTip } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { useKibana } from '../../../../common/lib/kibana';
import type { Indicator } from '../../../../../common/threat_intelligence/types/indicator';
import { BUTTON_ICON_LABEL } from './translations';
import { useInvestigateInTimeline } from '../../../hooks/use_investigate_in_timeline';
import { extractTimelineCapabilities } from '../../../../common/utils/timeline_capabilities';
import type { InvestigateActionEntryPoint } from '../../../../common/lib/telemetry';

export interface InvestigateInTimelineProps {
  /**
   * Value passed to the timeline. Used in combination with field if is type of {@link Indicator}.
   */
  data: Indicator;
  /**
   * The place that renders this button, reported in telemetry.
   */
  entryPoint: InvestigateActionEntryPoint;
  /**
   * Click event to close the popover in the parent component
   */
  onClick?: () => void;
  /**
   * Used for unit and e2e tests.
   */
  ['data-test-subj']?: string;
}

/**
 * Investigate in timeline button, uses the InvestigateInTimelineAction component (x-pack/solutions/security/plugins/security_solution/public/detections/components/alerts_table/timeline_actions/investigate_in_timeline_action.tsx)
 * retrieved from the SecuritySolutionContext.
 *
 * This component renders an {@link EuiContextMenu}.
 *
 * @returns investigate in timeline for a context menu
 */
export const InvestigateInTimelineContextMenu: VFC<InvestigateInTimelineProps> = ({
  data,
  entryPoint,
  onClick,
  'data-test-subj': dataTestSub,
}) => {
  const { investigateInTimelineFn } = useInvestigateInTimeline({ indicator: data, entryPoint });
  const {
    application: { capabilities },
  } = useKibana().services;

  const { read: hasAccessToTimeline } = extractTimelineCapabilities(capabilities);

  const menuItemClicked = useCallback(() => {
    if (onClick) onClick();
    investigateInTimelineFn();
  }, [investigateInTimelineFn, onClick]);

  if (!hasAccessToTimeline || !investigateInTimelineFn) {
    return null;
  }

  return (
    <EuiContextMenuItem icon="timeline" onClick={menuItemClicked} data-test-subj={dataTestSub}>
      <FormattedMessage
        defaultMessage="Investigate in Timeline"
        id="xpack.securitySolution.threatIntelligence.investigateInTimelineButton"
      />
    </EuiContextMenuItem>
  );
};

/**
 * Investigate in timeline button uses the InvestigateInTimelineAction component (x-pack/solutions/security/plugins/security_solution/public/detections/components/alerts_table/timeline_actions/investigate_in_timeline_action.tsx)
 * retrieved from the SecuritySolutionContext.
 *
 * This component renders an {@link EuiButtonIcon}.
 *
 * @returns add to timeline button icon
 */
export const InvestigateInTimelineButtonIcon: VFC<InvestigateInTimelineProps> = ({
  data,
  entryPoint,
  'data-test-subj': dataTestSub,
}) => {
  const { investigateInTimelineFn } = useInvestigateInTimeline({ indicator: data, entryPoint });
  const {
    application: { capabilities },
  } = useKibana().services;

  const { read: hasAccessToTimeline } = extractTimelineCapabilities(capabilities);

  if (!hasAccessToTimeline || !investigateInTimelineFn) {
    return null;
  }

  return (
    <EuiToolTip content={BUTTON_ICON_LABEL} disableScreenReaderOutput>
      <EuiButtonIcon
        aria-label={BUTTON_ICON_LABEL}
        color="text"
        data-test-subj={dataTestSub}
        iconType="timeline"
        onClick={investigateInTimelineFn}
        size="s"
      />
    </EuiToolTip>
  );
};
