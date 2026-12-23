/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiCallOut,
  EuiFlexGroup,
  EuiFlexItem,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import type { SandboxAlert } from './data';
import { SEVERITY_COLOR, SEVERITY_ORDER, countBySeverity } from './data';
import * as i18n from './translations';

/** Flask icon, inline so it never depends on the icon loader. */
const FlaskIcon = ({ className }: { className?: string }) => (
  <svg
    className={className}
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 2h4M7 2v4.5L3.4 12.4A1 1 0 0 0 4.3 14h7.4a1 1 0 0 0 .9-1.6L9 6.5V2" />
    <path d="M4.6 10.5h6.8" />
  </svg>
);

/** Diagonal "expand" arrows, inline so it never depends on the icon loader. */
export const ExpandIcon = ({ className }: { className?: string }) => (
  <svg
    className={className}
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
  </svg>
);

/** Small "?" that explains on hover that detonation alerts are not real alerts. */
export const SandboxHelpTooltip = () => (
  <EuiToolTip content={i18n.DISCLAIMER_TEXT} position="top">
    <span
      tabIndex={0}
      role="img"
      aria-label={i18n.DISCLAIMER_TITLE}
      css={{ display: 'inline-flex', cursor: 'help' }}
      data-test-subj="sandboxHelpTooltip"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="6.5" />
        <path d="M6.2 6.2a1.8 1.8 0 1 1 2.6 1.6c-.5.3-.8.7-.8 1.3" />
        <circle cx="8" cy="11.6" r="0.4" fill="currentColor" />
      </svg>
    </span>
  </EuiToolTip>
);

/** Tells users that detonation alerts are not real alerts. */
export const SandboxDisclaimer = ({ compact = false }: { compact?: boolean }) => (
  <EuiCallOut
    size="s"
    color="neutral"
    iconType={FlaskIcon}
    title={compact ? i18n.DISCLAIMER_SHORT : i18n.DISCLAIMER_TITLE}
    data-test-subj="sandboxAlertsDisclaimer"
  >
    {!compact && <p>{i18n.DISCLAIMER_TEXT}</p>}
  </EuiCallOut>
);

/** Background of every sandbox surface: diagonal gray stripes, unlike real alerts. */
export const useSandboxStripes = () => {
  const { euiTheme } = useEuiTheme();
  return `repeating-linear-gradient(135deg, color-mix(in srgb, ${euiTheme.colors.lightShade} 45%, transparent), color-mix(in srgb, ${euiTheme.colors.lightShade} 45%, transparent) 8px, transparent 8px, transparent 16px)`;
};

/** One bar split into severity segments, proportional to the number of alerts of each. */
export const SeverityBar = ({ alerts }: { alerts: SandboxAlert[] }) => {
  const counts = countBySeverity(alerts);
  return (
    <div
      css={{ display: 'flex', gap: 3, width: '100%' }}
      role="img"
      aria-label={SEVERITY_ORDER.map((s) => `${counts[s]} ${s}`).join(', ')}
      data-test-subj="sandboxSeverityBar"
    >
      {SEVERITY_ORDER.filter((s) => counts[s] > 0).map((severity) => (
        <div
          key={severity}
          css={{ height: 6, borderRadius: 3, background: SEVERITY_COLOR[severity] }}
          style={{ flexGrow: counts[severity], flexBasis: 0 }}
          title={`${severity}: ${counts[severity]}`}
        />
      ))}
    </div>
  );
};

/** Pill with the number of alerts of the most severe level, e.g. "3 | High". */
export const SeverityPill = ({ count, severity }: { count: number; severity: string }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiFlexGroup
      gutterSize="none"
      alignItems="center"
      responsive={false}
      css={{
        border: `1px solid ${euiTheme.colors.borderBasePlain}`,
        borderRadius: 100,
        overflow: 'hidden',
        width: 'fit-content',
      }}
    >
      <EuiFlexItem grow={false} css={{ padding: '2px 10px' }}>
        <EuiText size="xs">
          <strong>{count}</strong>
        </EuiText>
      </EuiFlexItem>
      <EuiFlexItem
        grow={false}
        css={{ padding: '2px 10px', borderLeft: `1px solid ${euiTheme.colors.borderBasePlain}` }}
      >
        <EuiText size="xs">{severity}</EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};
