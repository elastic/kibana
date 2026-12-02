/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiPanel, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import type { Severity } from '@kbn/securitysolution-io-ts-alerting-types';
import { useRiskSeverityColors } from '../../../../common/utils/risk_color_palette';
import type { DetectionSummary } from '../sessions/build_detections';
import { DETECTION_COUNTS, DETECTIONS_TITLE } from '../translations';
import { DetectionSeverityBadge, getShortRuleName } from './detection_badge';

export const DETECTIONS_STRIP_TEST_ID = 'aiSecurityDetectionsStrip';

export interface DetectionsStripProps {
  readonly detections: readonly DetectionSummary[];
  readonly activeRule: string | null;
  readonly onToggleRule: (rule: string) => void;
}

/**
 * The rules that fired in the last 7 days, most severe first, each in its severity colour with
 * its count of alerts and agents. A click filters the table to the agents it fired on.
 */
export const DetectionsStrip = ({ detections, activeRule, onToggleRule }: DetectionsStripProps) => {
  const { euiTheme } = useEuiTheme();
  const colors = useRiskSeverityColors();
  if (detections.length === 0) return null;
  return (
    <div data-test-subj={DETECTIONS_STRIP_TEST_ID}>
      <EuiTitle size="xs">
        <h4>{DETECTIONS_TITLE}</h4>
      </EuiTitle>
      <EuiFlexGroup gutterSize="s" wrap responsive={false} css={{ marginTop: euiTheme.size.s }}>
        {detections.map(({ rule, severity, alerts, rowIds }) => {
          const color =
            colors[(severity?.toLowerCase() ?? 'low') as Severity] ?? euiTheme.colors.mediumShade;
          return (
            <EuiFlexItem key={rule} grow={false}>
              <EuiPanel
                hasBorder
                paddingSize="s"
                color={activeRule === rule ? 'primary' : 'plain'}
                onClick={() => onToggleRule(rule)}
                aria-pressed={activeRule === rule}
                css={{ borderLeft: `${euiTheme.size.xs} solid ${color}` }}
                data-test-subj={`aiSecurityDetection-${rule}`}
              >
                <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap={false}>
                  <EuiFlexItem grow={false}>
                    <DetectionSeverityBadge severity={severity} />
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiText size="s">
                      <strong>{getShortRuleName(rule)}</strong>
                    </EuiText>
                    <EuiText size="xs" color="subdued">
                      {DETECTION_COUNTS(alerts, rowIds.length)}
                    </EuiText>
                  </EuiFlexItem>
                </EuiFlexGroup>
              </EuiPanel>
            </EuiFlexItem>
          );
        })}
      </EuiFlexGroup>
    </div>
  );
};
