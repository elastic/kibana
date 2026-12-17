/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiIconTip, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { PAGE_MIN_VITAL_SAMPLES, type CoreWebVitalsAssessment } from '../../common/page_assessment';

const ASSESSMENTS: Record<
  CoreWebVitalsAssessment,
  {
    label: string;
    color: 'success' | 'danger' | 'hollow';
    icon: { type: string; color: 'success' | 'danger' | 'subdued' };
    tooltip: string;
  }
> = {
  pass: {
    label: i18n.translate('xpack.digitalExperience.coreWebVitals.pass', {
      defaultMessage: 'Passed',
    }),
    color: 'success',
    icon: { type: 'checkCircleFill', color: 'success' },
    tooltip: i18n.translate('xpack.digitalExperience.coreWebVitals.passTooltip', {
      defaultMessage:
        'LCP, INP and CLS are good at the 75th percentile: LCP up to 2.5 s, INP up to 200 ms, CLS up to 0.1.',
    }),
  },
  fail: {
    label: i18n.translate('xpack.digitalExperience.coreWebVitals.fail', {
      defaultMessage: 'Failed',
    }),
    color: 'danger',
    icon: { type: 'errorFill', color: 'danger' },
    tooltip: i18n.translate('xpack.digitalExperience.coreWebVitals.failTooltip', {
      defaultMessage:
        'At least one of LCP, INP and CLS is not good at the 75th percentile: LCP above 2.5 s, INP above 200 ms or CLS above 0.1.',
    }),
  },
  insufficient: {
    label: i18n.translate('xpack.digitalExperience.coreWebVitals.insufficient', {
      defaultMessage: 'Not enough data',
    }),
    color: 'hollow',
    icon: { type: 'minusCircle', color: 'subdued' },
    tooltip: i18n.translate('xpack.digitalExperience.coreWebVitals.insufficientTooltip', {
      defaultMessage:
        'LCP or CLS has fewer than {count} measurements, too few to rate the page. A page reached only by route changes has no LCP.',
      values: { count: PAGE_MIN_VITAL_SAMPLES },
    }),
  },
  notReported: {
    label: i18n.translate('xpack.digitalExperience.coreWebVitals.notReported', {
      defaultMessage: 'Not reported',
    }),
    color: 'hollow',
    icon: { type: 'minusCircle', color: 'subdued' },
    tooltip: i18n.translate('xpack.digitalExperience.coreWebVitals.notReportedTooltip', {
      defaultMessage:
        'The web vitals carry the route of their page and no URL, and this app reports no route, so they cannot be attributed to the page.',
    }),
  },
};

/** Whether a page passes the Core Web Vitals, with what that means on hover and focus. */
export function CoreWebVitalsBadge({
  assessment,
  'data-test-subj': dataTestSubj,
}: {
  assessment: CoreWebVitalsAssessment;
  'data-test-subj'?: string;
}) {
  const { label, color, tooltip } = ASSESSMENTS[assessment];
  return (
    <EuiToolTip content={tooltip}>
      <EuiBadge
        color={color}
        tabIndex={0}
        data-test-subj={dataTestSubj}
        data-assessment={assessment}
      >
        {label}
      </EuiBadge>
    </EuiToolTip>
  );
}

/** Whether a page passes the Core Web Vitals as an icon, for a cell that shows the vitals too. */
export function CoreWebVitalsIcon({
  assessment,
  'data-test-subj': dataTestSubj,
}: {
  assessment: CoreWebVitalsAssessment;
  'data-test-subj'?: string;
}) {
  const { label, icon, tooltip } = ASSESSMENTS[assessment];
  return (
    <span data-test-subj={dataTestSubj} data-assessment={assessment} css={{ display: 'flex' }}>
      <EuiIconTip
        type={icon.type}
        color={icon.color}
        title={label}
        content={tooltip}
        aria-label={label}
      />
    </span>
  );
}
