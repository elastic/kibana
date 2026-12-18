/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { type ReactNode } from 'react';
import { EuiText, EuiToolTip, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { EmptyCellValue } from '@kbn/shared-ux-column-presets';

export const NOT_REPORTED = i18n.translate(
  'xpack.digitalExperience.overview.topPages.notReported',
  {
    defaultMessage:
      'Not reported for this page: the app reports no route, and the web vitals and JS errors carry the route and no URL.',
  }
);

/** A value the page does not have, with why on hover and focus; never a zero. */
export function UnknownValue({ reason }: { reason: string }) {
  return (
    <EuiToolTip content={reason}>
      <span tabIndex={0} data-test-subj="digitalExperienceTopPageUnknown">
        <EmptyCellValue />
      </span>
    </EuiToolTip>
  );
}

/**
 * Two values of a row in one cell, the second smaller under the first, as the compact Top pages
 * shows a pair of columns where the panel is too narrow for both.
 */
export function StackedValue({ primary, secondary }: { primary: ReactNode; secondary: ReactNode }) {
  const { euiTheme } = useEuiTheme();
  return (
    <div css={{ display: 'flex', flexDirection: 'column', gap: euiTheme.size.xs }}>
      <div>{primary}</div>
      <EuiText size="xs" color="subdued">
        {secondary}
      </EuiText>
    </div>
  );
}
