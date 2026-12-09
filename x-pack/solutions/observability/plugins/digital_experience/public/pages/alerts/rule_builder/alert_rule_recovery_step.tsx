/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { useController, useFormContext } from 'react-hook-form';
import { EuiFieldNumber, EuiFormRow } from '@elastic/eui';
import type { FormValues, RuleBuilderRecoveryStepProps } from '@kbn/alerting-v2-rule-form';
import { recoveryStrategy } from '@kbn/alerting-v2-schemas';
import { i18n } from '@kbn/i18n';
import { buildAlertRuleRecovery } from '../../../../common/alert_templates';
import { getAlertTemplateComparison } from '../../../../common/types/alerts';
import { getThresholdUnitLabel, isPercentageTemplate } from '../alert_template_meta';
import {
  isBuilderRecoveryValid,
  parseBuilderRecoveryThreshold,
  type AlertRuleBuilderState,
} from './builder_state';
import { useSyncRuleRecovery } from './use_sync_rule_form';

/** The custom recovery of a Digital Experience rule: the value a group must get back to. */
export const AlertRuleRecoveryStep = ({
  builderState: state,
  setBuilderState,
  initBuilderState,
}: RuleBuilderRecoveryStepProps<AlertRuleBuilderState>) => {
  // Starts at the alert threshold, the recovery of a rule without a custom one.
  const hasSeeded = useRef(false);
  useEffect(() => {
    if (hasSeeded.current) {
      return;
    }
    hasSeeded.current = true;
    if (state.recoveryThreshold === undefined) {
      initBuilderState({ ...state, recoveryThreshold: state.threshold });
    }
  }, [state, initBuilderState]);

  const { templateId, vital, metric, threshold } = state;
  const recoveryThreshold = parseBuilderRecoveryThreshold(state);
  const recovery = useMemo(
    () => buildAlertRuleRecovery({ templateId, recoveryThreshold }),
    [templateId, recoveryThreshold]
  );
  useSyncRuleRecovery(recovery);

  const isAbove = getAlertTemplateComparison(templateId) === 'gt';
  const unitLabel = getThresholdUnitLabel({ templateId, vital, metric });
  const isInvalid = state.recoveryThreshold !== undefined && recoveryThreshold === undefined;
  const sideError = isAbove
    ? i18n.translate('xpack.digitalExperience.alerts.recovery.mustBeAtOrBelow', {
        defaultMessage: 'Enter a value at or below the alert threshold.',
      })
    : i18n.translate('xpack.digitalExperience.alerts.recovery.mustBeAtOrAbove', {
        defaultMessage: 'Enter a value at or above the alert threshold.',
      });

  // The Outcome step validates the form's recovery before moving on, which this rule joins.
  const { getValues } = useFormContext<FormValues>();
  const latestState = useRef(state);
  latestState.current = state;
  useController<FormValues, 'recovery.segment'>({
    name: 'recovery.segment',
    rules: {
      validate: () =>
        getValues('recovery.strategy') !== recoveryStrategy.condition ||
        isBuilderRecoveryValid(latestState.current) ||
        sideError,
    },
  });

  return (
    <EuiFormRow
      label={
        isAbove
          ? i18n.translate('xpack.digitalExperience.alerts.recovery.atOrBelowLabel', {
              defaultMessage: 'Recover when at or below',
            })
          : i18n.translate('xpack.digitalExperience.alerts.recovery.atOrAboveLabel', {
              defaultMessage: 'Recover when at or above',
            })
      }
      helpText={i18n.translate('xpack.digitalExperience.alerts.recovery.help', {
        defaultMessage: 'The alert threshold is {threshold} {unit}.',
        values: { threshold, unit: unitLabel },
      })}
      isInvalid={isInvalid}
      error={isInvalid ? sideError : undefined}
      fullWidth
    >
      <EuiFieldNumber
        isInvalid={isInvalid}
        fullWidth
        data-test-subj="digitalExperienceAlertRecoveryThresholdInput"
        value={state.recoveryThreshold ?? ''}
        min={0}
        max={isPercentageTemplate(templateId) ? 100 : undefined}
        step="any"
        append={unitLabel}
        onChange={(event) => setBuilderState({ ...state, recoveryThreshold: event.target.value })}
      />
    </EuiFormRow>
  );
};
