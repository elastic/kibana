/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { getEbtProps } from '@kbn/ebt-click';
import {
  EuiBadge,
  EuiFieldNumber,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSwitch,
  EuiSpacer,
  EuiText,
  useEuiTheme,
} from '@elastic/eui';
import { KbnInfoCallout, KbnWarningCallout } from '@kbn/ui-callout';
import {
  NIGHTSHIFT_EBT_ACTIONS,
  NIGHTSHIFT_EBT_ELEMENTS,
} from '../../../../../common/ebt_constants';
import { getEbtLabelProps } from '../../../../../common/ebt_label_props';
import { GlobalLimitCallout } from '../../../list/global_limit_callout';
import { useGlobalLimit } from '../../../hooks/use_global_limit';
import { triggerLabels } from './translations';
import { isValidDailyLimit } from '../validation';
import {
  MAX_DAILY_LIMIT,
  SOFT_DAILY_LIMIT,
  UNLIMITED_DAILY_LIMIT,
  getDailyUsageTone,
  suggestRaisedLimit,
  type DailyUsageTone,
} from '../../../utils/daily_usage';

interface DailyLimitState {
  value: string;
  usedToday?: number;
  scheduledRunsPerDay?: number;
}

const getUsageTone = ({ value, usedToday }: DailyLimitState): DailyUsageTone => {
  const limit = Number(value);
  return usedToday === undefined || value === UNLIMITED_DAILY_LIMIT || limit < 1
    ? 'healthy'
    : getDailyUsageTone(usedToday, limit);
};

const isBelowSchedule = ({ value, scheduledRunsPerDay }: DailyLimitState): boolean =>
  value !== UNLIMITED_DAILY_LIMIT &&
  isValidDailyLimit(value) &&
  scheduledRunsPerDay !== undefined &&
  Number(value) < scheduledRunsPerDay;

/** Whether the limit is invalid or has a usage or schedule warning the user should see. */
export const needsDailyLimitAttention = (state: DailyLimitState): boolean =>
  !isValidDailyLimit(state.value) || getUsageTone(state) !== 'healthy' || isBelowSchedule(state);

export const DailyLimitField = ({
  value,
  helpText,
  onChange,
  usedToday,
  savedLimit,
  onRaiseLimit,
  readOnly = false,
  scheduledRunsPerDay,
}: {
  value: string;
  helpText: string;
  onChange: (value: string) => void;
  usedToday?: number;
  savedLimit?: number;
  onRaiseLimit?: (limit: number) => void;
  readOnly?: boolean;
  scheduledRunsPerDay?: number;
}) => {
  const { euiTheme } = useEuiTheme();
  const {
    blockingLimit,
    limit: globalInvestigationLimit,
    settingsHref: globalLimitSettingsHref,
  } = useGlobalLimit();
  const isUnlimited = value === UNLIMITED_DAILY_LIMIT;
  const limit = Number(value);
  const tone = getUsageTone({ value, usedToday });
  const raisedLimit = suggestRaisedLimit(usedToday ?? 0, limit);
  const raise = readOnly ? onRaiseLimit : (next: number) => onChange(String(next));
  const raiseAction =
    raise && raisedLimit > limit
      ? {
          primary: {
            children: triggerLabels.getRaiseLimit(raisedLimit),
            onClick: () => raise(raisedLimit),
            'data-test-subj': 'automationDailyLimitRaise',
            ...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RAISE_AUTOMATION_DAILY_LIMIT,
              element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
            }),
          },
        }
      : undefined;
  const calloutCss = { marginBlockStart: euiTheme.size.s };
  return (
    <div>
      <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false} wrap>
        <EuiFlexItem grow={false}>
          <EuiText size="s">
            <strong>{triggerLabels.dailyLimit}</strong>
          </EuiText>
        </EuiFlexItem>
        {readOnly ? (
          <EuiFlexItem grow={false}>
            <EuiBadge data-test-subj="automationDailyLimit">
              {isUnlimited ? triggerLabels.noLimit : `${value} ${triggerLabels.perDay}`}
            </EuiBadge>
          </EuiFlexItem>
        ) : (
          <EuiFlexItem grow={false}>
            <EuiBadge color="success">{triggerLabels.recommended}</EuiBadge>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      {!readOnly && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup
            alignItems="center"
            gutterSize="m"
            responsive={false}
            wrap
            css={{ minBlockSize: 32 }}
          >
            <EuiFlexItem grow={false}>
              <EuiSwitch
                compressed
                label={triggerLabels.noDailyLimit}
                checked={isUnlimited}
                onChange={(event) => onChange(event.target.checked ? UNLIMITED_DAILY_LIMIT : '20')}
                data-test-subj="automationDailyLimitUnlimited"
                {...getEbtProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTOMATION_UNLIMITED_LIMIT,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
                })}
                labelProps={getEbtLabelProps({
                  action: NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTOMATION_UNLIMITED_LIMIT,
                  element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_FORM,
                })}
              />
            </EuiFlexItem>
            {!isUnlimited && (
              <EuiFlexItem grow={false} css={{ width: 180 }}>
                <EuiFieldNumber
                  compressed
                  aria-label={triggerLabels.dailyLimit}
                  min={1}
                  max={MAX_DAILY_LIMIT}
                  step={1}
                  value={value}
                  isInvalid={!isValidDailyLimit(value)}
                  append={triggerLabels.perDay}
                  onChange={(event) => onChange(event.target.value)}
                  fullWidth
                  data-test-subj="automationDailyLimit"
                />
              </EuiFlexItem>
            )}
          </EuiFlexGroup>
        </>
      )}
      <EuiSpacer size="xs" />
      <EuiText size="s" color="subdued">
        {isUnlimited ? triggerLabels.noDailyLimitHelp : helpText}
      </EuiText>
      {usedToday !== undefined && blockingLimit && globalInvestigationLimit !== undefined ? (
        <div css={calloutCss}>
          <GlobalLimitCallout
            group={blockingLimit}
            limit={globalInvestigationLimit}
            settingsHref={globalLimitSettingsHref}
          />
        </div>
      ) : (
        <>
          {usedToday !== undefined && tone === 'exceeded' && (
            <KbnWarningCallout
              announceOnMount={false}
              size="s"
              css={calloutCss}
              title={triggerLabels.dailyLimitReached}
              text={triggerLabels.getDailyLimitReachedBody(usedToday, limit)}
              actionProps={raiseAction}
              data-test-subj="automationDailyLimitReachedCallout"
            />
          )}
          {usedToday !== undefined && tone === 'high' && (
            <KbnWarningCallout
              announceOnMount={false}
              size="s"
              css={calloutCss}
              title={triggerLabels.dailyLimitApproaching}
              text={triggerLabels.getDailyLimitApproachingBody(usedToday, limit)}
              actionProps={raiseAction}
              data-test-subj="automationDailyLimitApproachingCallout"
            />
          )}
        </>
      )}
      {scheduledRunsPerDay !== undefined && isBelowSchedule({ value, scheduledRunsPerDay }) && (
        <KbnWarningCallout
          announceOnMount={false}
          size="s"
          css={calloutCss}
          title={triggerLabels.limitBelowScheduleTitle}
          text={triggerLabels.getLimitBelowScheduleBody(scheduledRunsPerDay, limit)}
          data-test-subj="automationDailyLimitBelowScheduleCallout"
        />
      )}
      {!isUnlimited && limit > SOFT_DAILY_LIMIT && (
        <KbnWarningCallout
          announceOnMount={false}
          size="s"
          css={calloutCss}
          title={triggerLabels.highDailyLimit}
          text={
            <>
              <p>{triggerLabels.getHighDailyLimitBody(limit, SOFT_DAILY_LIMIT)}</p>
              <p>{triggerLabels.getPlanLimitBody(MAX_DAILY_LIMIT)}</p>
            </>
          }
          data-test-subj="automationDailyLimitSoftCapCallout"
        />
      )}
      {!readOnly && !isUnlimited && savedLimit !== undefined && savedLimit !== limit && (
        <KbnInfoCallout
          announceOnMount={false}
          size="s"
          css={calloutCss}
          title={triggerLabels.getUnsavedLimitTitle(limit)}
          text={<p>{triggerLabels.getUnsavedLimitBody(savedLimit)}</p>}
          data-test-subj="automationDailyLimitUnsavedCallout"
        />
      )}
    </div>
  );
};
