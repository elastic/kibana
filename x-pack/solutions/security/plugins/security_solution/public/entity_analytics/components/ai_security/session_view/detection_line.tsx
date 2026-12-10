/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiLink, EuiText } from '@elastic/eui';
import { DetectionSeverityBadge } from '../components/detection_badge';

/**
 * One detection on one line: its severity, then its name. The name is the link that opens what the detection is, and under
 * it in grey is what else can be reached from it. There is no filled button.
 */
export const DetectionLine = ({
  severity,
  name,
  onOpen,
  openLabel,
  meta,
  'data-test-subj': dataTestSubj,
  linkTestSubj,
}: {
  severity?: string;
  name: string;
  /** What the name opens. Absent where there is nothing to open, and the name is then plain. */
  onOpen?: (trigger: HTMLElement) => void;
  openLabel?: string;
  meta?: React.ReactNode;
  'data-test-subj'?: string;
  linkTestSubj?: string;
}) => (
  <div css={{ overflowWrap: 'anywhere' }} data-test-subj={dataTestSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="baseline" responsive={false} wrap={false}>
      <EuiFlexItem grow={false}>
        <DetectionSeverityBadge severity={severity} />
      </EuiFlexItem>
      <EuiFlexItem css={{ minWidth: 0 }}>
        {onOpen ? (
          <EuiLink
            onClick={(event: React.MouseEvent<HTMLElement>) => onOpen(event.currentTarget)}
            aria-label={openLabel}
            title={openLabel}
            data-test-subj={linkTestSubj}
          >
            <strong>{name}</strong>
          </EuiLink>
        ) : (
          <EuiText size="s">
            <strong>{name}</strong>
          </EuiText>
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
    {meta && (
      <EuiText size="xs" color="subdued">
        {meta}
      </EuiText>
    )}
  </div>
);
