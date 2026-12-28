/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import type { TriggerFormValues } from '../../automation_form_values';
import { PillPopover } from '../pills/pill_popover';
import { Sentence, SentenceIcon } from '../pills/sentence';
import { alertSeverityLabels, alertSourceLabels, triggerLabels } from '../translations';
import { useRuleCatalog } from '../../../../../../data/rules/use_rule_catalog';
import { RulePicker } from './rule_picker';
import { rulePillLabel } from './rule_selection';
import { AlertSeverityPicker } from './alert_severity_picker';
import {
  AlertSourcePicker,
  alertSourcePillLabel,
  allowsRuleSelection,
} from './alert_source_picker';
import { getSupportedAlertSeverities } from '../../alert_severity';
import { getAlertSeverityError } from '../../validation';

export const AlertTriggerEditor = ({
  trigger,
  onChange,
  readOnly = false,
}: {
  trigger: Extract<TriggerFormValues, { kind: 'alert' }>;
  onChange: (trigger: TriggerFormValues) => void;
  readOnly?: boolean;
}) => {
  const { data: catalog = [], isComplete } = useRuleCatalog();
  const completeCatalog = isComplete ? catalog : undefined;
  const supportedSeverities = getSupportedAlertSeverities(trigger, completeCatalog);
  const severityError = getAlertSeverityError(trigger, completeCatalog);
  const { ruleNamePattern, ruleNames, ruleTags } = trigger;
  const canPickRules = allowsRuleSelection(trigger);
  const savedRuleFilters = [ruleNamePattern.trim(), ...ruleNames, ...ruleTags].filter(Boolean);
  const showSeverity = !readOnly || trigger.severities.length > 0;
  const rulesLabel =
    ruleNamePattern.trim() && ruleNames.length === 0 && ruleTags.length === 0
      ? ruleNamePattern.trim()
      : rulePillLabel(catalog, { ruleNames, ruleTags });

  const sourceLabel = alertSourcePillLabel(trigger);
  const source = readOnly ? (
    <EuiBadge>{sourceLabel}</EuiBadge>
  ) : (
    <PillPopover
      ariaLabel={alertSourceLabels.title}
      label={sourceLabel}
      testSubject="automationAlertSources"
    >
      {() => (
        <AlertSourcePicker
          trigger={trigger}
          onChange={(next) =>
            onChange(
              allowsRuleSelection(next)
                ? next
                : { ...next, ruleNamePattern: '', ruleNames: [], ruleTags: [] }
            )
          }
        />
      )}
    </PillPopover>
  );
  const rules = readOnly ? (
    <EuiBadge>{rulesLabel}</EuiBadge>
  ) : (
    <PillPopover
      ariaLabel={triggerLabels.anyRule}
      label={rulesLabel}
      testSubject="automationRulePicker"
    >
      {() => <RulePicker trigger={trigger} onChange={onChange} />}
    </PillPopover>
  );

  return (
    <FormattedMessage
      id="xpack.nightshift.automations.flyout.alertTriggerDescription"
      defaultMessage="<lead>When an alert</lead> <text>from</text> {source} {hasRules, select, true {<text>matching</text> {rules} } other {}}<text>changes to</text> {active}"
      values={{
        lead: (chunks) => (
          <EuiText size="s">
            <strong>{chunks}</strong>
          </EuiText>
        ),
        text: (chunks) => <EuiText size="s">{chunks}</EuiText>,
        hasRules: String(canPickRules),
        source,
        rules,
        active: <EuiBadge>{triggerLabels.active}</EuiBadge>,
      }}
    >
      {(sentence) => (
        <>
          <Sentence>
            <SentenceIcon type="logoElastic" />
            {React.Children.toArray(sentence).filter(
              (child) => typeof child !== 'string' || child.trim().length > 0
            )}
            {showSeverity && (
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{alertSeverityLabels.withSeverity}</EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <AlertSeverityPicker
                    values={trigger.severities}
                    supportedValues={supportedSeverities}
                    isInvalid={severityError !== undefined}
                    onChange={(severities) => onChange({ ...trigger, severities })}
                    readOnly={readOnly}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
          </Sentence>
          {!canPickRules && savedRuleFilters.length > 0 && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs">
                <FormattedMessage
                  id="xpack.nightshift.automations.flyout.savedRuleFiltersDescription"
                  defaultMessage="This trigger still applies saved rule filters: {filters}"
                  values={{ filters: savedRuleFilters.join(', ') }}
                />
              </EuiText>
              {!readOnly && (
                <EuiButtonEmpty
                  data-test-subj="nightshiftAlertTriggerEditorClearSavedRuleFiltersButton"
                  size="xs"
                  flush="left"
                  onClick={() =>
                    onChange({ ...trigger, ruleNamePattern: '', ruleNames: [], ruleTags: [] })
                  }
                >
                  <FormattedMessage
                    id="xpack.nightshift.automations.flyout.clearSavedRuleFiltersButtonLabel"
                    defaultMessage="Clear saved rule filters"
                  />
                </EuiButtonEmpty>
              )}
            </>
          )}
          {severityError && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="danger" role="alert">
                {severityError}
              </EuiText>
            </>
          )}
          {showSeverity && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="subdued">
                {alertSeverityLabels.help}
              </EuiText>
            </>
          )}
        </>
      )}
    </FormattedMessage>
  );
};
