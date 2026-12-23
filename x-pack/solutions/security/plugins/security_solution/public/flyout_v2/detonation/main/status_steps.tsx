/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiIcon, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { DETONATION_STEPS, REPORT } from '../report_data';
import * as i18n from '../translations';

export const DETONATION_STATUS_STEPS_TEST_ID = 'detonationStatusSteps';
export const detonationStatusStepTestId = (id: string) => `detonationStatusStep-${id}`;

const STEP_TITLES = {
  submitted: i18n.SUBMITTED,
  in_progress: i18n.STATUS_IN_PROGRESS,
  completed: i18n.STEP_COMPLETED,
} as const;

interface Step {
  id: string;
  title: string;
  time: string;
  detail: string;
  /** Icon of the step, and its color token. */
  icon: 'checkCircleFill' | 'warning';
  color: 'success' | 'warning' | 'danger';
}

/**
 * The steps of a finished detonation, as a row: submitted, in progress, completed, and the
 * verdict, with a line between them. Every step before the verdict is done; the verdict takes the
 * color and the icon of its severity.
 */
export const StatusSteps = memo(() => {
  const { euiTheme } = useEuiTheme();

  const steps = useMemo<Step[]>(() => {
    const isBenign = REPORT.verdict === 'Benign';
    return [
      ...DETONATION_STEPS.map(({ id, time, detail }): Step => ({
        id,
        title: STEP_TITLES[id],
        time,
        detail,
        icon: 'checkCircleFill',
        color: 'success',
      })),
      {
        id: 'verdict',
        title: i18n.STEP_VERDICT,
        time: REPORT.verdict,
        detail: `${REPORT.score}/100`,
        icon: isBenign ? 'checkCircleFill' : 'warning',
        color: isBenign ? 'success' : REPORT.verdict === 'Malicious' ? 'danger' : 'warning',
      },
    ];
  }, []);

  return (
    <ol
      aria-label={i18n.DETONATION_STATUS}
      css={css`
        display: grid;
        grid-template-columns: repeat(${steps.length}, minmax(0, 1fr));
        gap: ${euiTheme.size.s};
        list-style: none;
        margin: 0;
        padding: 0;
      `}
      data-test-subj={DETONATION_STATUS_STEPS_TEST_ID}
    >
      {steps.map(({ id, title, time, detail, icon, color }, index) => (
        <li key={id} data-test-subj={detonationStatusStepTestId(id)} css={{ minWidth: 0 }}>
          <div css={{ display: 'flex', alignItems: 'center', marginBlockEnd: euiTheme.size.xs }}>
            <EuiIcon type={icon} color={color} size="m" aria-hidden={true} />
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                css={css`
                  flex: 1;
                  height: ${euiTheme.border.width.thick};
                  margin-inline: ${euiTheme.size.xs};
                  background: ${euiTheme.colors.borderBaseSuccess};
                  border-radius: ${euiTheme.border.radius.small};
                `}
              />
            )}
          </div>
          <EuiText size="s">
            <strong>{title}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued">
            {time}
          </EuiText>
          <EuiText size="xs" color="subdued">
            {detail}
          </EuiText>
        </li>
      ))}
    </ol>
  );
});

StatusSteps.displayName = 'StatusSteps';
