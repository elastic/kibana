/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiToolTip, useEuiTheme } from '@elastic/eui';
import type { SessionSummary } from '../../../../common/sessions';
import { browserOf, clientSummaryOf } from '../../../utils/describe_session';
import { browserIcon, osIcon } from '../../../components/client_icons';

export function SessionClient({ session }: { session: Pick<SessionSummary, 'userAgent' | 'geo'> }) {
  const { euiTheme, colorMode } = useEuiTheme();
  const label = clientSummaryOf(session);
  if (!label) {
    return null;
  }
  const {
    userAgent: { browser, os },
    geo: { countryIso },
  } = session;
  const browserLabel = browserOf(session);
  return (
    <EuiToolTip content={label} display="block">
      <span
        role="img"
        tabIndex={0}
        aria-label={label}
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: euiTheme.size.s,
          color: euiTheme.colors.textSubdued,
          fontSize: euiTheme.size.m,
          minHeight: `calc(${euiTheme.size.base} + ${euiTheme.size.xs})`,
        }}
      >
        {browserLabel &&
          (browserIcon(browser) ?? <span className="eui-textTruncate">{browserLabel}</span>)}
        {os && (osIcon(os, colorMode === 'DARK') ?? <span className="eui-textTruncate">{os}</span>)}
        {countryIso && (
          <span
            css={
              browserLabel || os
                ? { borderInlineStart: euiTheme.border.thin, paddingInlineStart: euiTheme.size.s }
                : undefined
            }
          >
            {countryIso}
          </span>
        )}
      </span>
    </EuiToolTip>
  );
}
