/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiFlexGroup, EuiFlexItem, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  MESSAGE_FILTER_RULE_TYPE_IDS,
  supportsMessageFilter,
} from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS } from '../../../../../../common/ebt_constants';
import type { TriggerFormValues } from '../../automation_form_values';
import { PillPopover } from '../pills/pill_popover';
import { Sentence, SentenceIcon } from '../pills/sentence';
import {
  alertFilterLabels,
  alertSeverityLabels,
  alertSourceLabels,
  triggerLabels,
} from '../translations';
import { useRuleCatalog } from '../../../../../../data/rules/use_rule_catalog';
import { useRuleTypes, type RuleTypeOption } from '../../../../../../data/rules/use_rule_types';
import { MessageFilterPill } from '../pills/message_filter_pill';
import { MultiSelectPill } from '../pills/multi_select_pill';
import { RulePicker } from './rule_picker';
import { rulePillLabel } from './rule_selection';
import { AlertSeverityPicker } from './alert_severity_picker';
import {
  AlertSourcePicker,
  alertSourcePillLabel,
  allowsRuleSelection,
} from './alert_source_picker';
import { getSupportedAlertSeverities } from '../../alert_severity';
import {
  getAlertSeverityError,
  getClassicOnlyFiltersError,
  getUnsupportedReasonFilterError,
} from '../../validation';

type AlertTrigger = Extract<TriggerFormValues, { kind: 'alert' }>;

const ruleTypeLabel = (ruleTypeIds: string[], ruleTypes: RuleTypeOption[]): string => {
  if (ruleTypeIds.length === 0) return alertFilterLabels.anyRuleType;
  if (ruleTypeIds.length > 1) return alertFilterLabels.ruleTypeCount(ruleTypeIds.length);
  return ruleTypes.find(({ id }) => id === ruleTypeIds[0])?.name ?? ruleTypeIds[0];
};

/**
 * The action groups of the selected rule types. When several are selected, each group is named after
 * every selected rule type that has it, since the filter matches the group id in all of them.
 */
const getActionGroupOptions = (ruleTypeIds: string[], ruleTypes: RuleTypeOption[]) => {
  const selected = ruleTypes.filter(({ id }) => ruleTypeIds.includes(id));
  const options = new Map<string, { name: string; ruleTypeNames: string[] }>();
  for (const ruleType of selected) {
    for (const group of ruleType.actionGroups) {
      const option = options.get(group.id) ?? { name: group.name, ruleTypeNames: [] };
      option.ruleTypeNames.push(ruleType.name);
      options.set(group.id, option);
    }
  }
  return [...options].map(([value, { name, ruleTypeNames }]) => ({
    value,
    label:
      selected.length > 1 ? `${name} · ${i18n.formatList('conjunction', ruleTypeNames)}` : name,
  }));
};

const actionGroupLabel = (
  actionGroups: string[],
  options: Array<{ value: string; label: string }>
): string =>
  actionGroups.length === 0
    ? alertFilterLabels.anyActionGroup
    : i18n.formatList(
        'disjunction',
        actionGroups.map((id) => options.find(({ value }) => value === id)?.label ?? id)
      );

/** Drops action groups that no selected rule type has, once the rule types are known. */
const withRuleTypes = (
  trigger: AlertTrigger,
  ruleTypeIds: string[],
  ruleTypes: RuleTypeOption[] | undefined
): AlertTrigger => {
  if (!ruleTypes) return { ...trigger, ruleTypeIds };
  const offered = new Set(getActionGroupOptions(ruleTypeIds, ruleTypes).map(({ value }) => value));
  return {
    ...trigger,
    ruleTypeIds,
    actionGroups: trigger.actionGroups.filter((group) => offered.has(group)),
  };
};

export const AlertTriggerEditor = ({
  trigger,
  onChange,
  readOnly = false,
}: {
  trigger: AlertTrigger;
  onChange: (trigger: TriggerFormValues) => void;
  readOnly?: boolean;
}) => {
  const { data: catalog = [], isComplete } = useRuleCatalog();
  const completeCatalog = isComplete ? catalog : undefined;
  const supportedSeverities = getSupportedAlertSeverities(trigger, completeCatalog);
  const severityError = getAlertSeverityError(trigger, completeCatalog);
  const classicOnlyError = getClassicOnlyFiltersError(trigger);
  const { data: ruleTypes, isError: isRuleTypesError } = useRuleTypes();
  const actionGroupOptions = getActionGroupOptions(trigger.ruleTypeIds, ruleTypes ?? []);
  const showRuleTypes = !readOnly || trigger.ruleTypeIds.length > 0;
  const showActionGroups =
    trigger.actionGroups.length > 0 || (!readOnly && trigger.ruleTypeIds.length > 0);
  const showReason = !readOnly || trigger.messageFilter.trim() !== '';
  const reasonSupported = supportsMessageFilter(trigger.ruleTypeIds);
  const reasonError = getUnsupportedReasonFilterError(trigger);
  const showReasonUnsupported = showReason && !readOnly && !reasonSupported;
  const reasonRuleTypeNames = i18n.formatList(
    'disjunction',
    MESSAGE_FILTER_RULE_TYPE_IDS.map(
      (id) => (ruleTypes ?? []).find((ruleType) => ruleType.id === id)?.name ?? id
    )
  );
  const showFilterHelp =
    !readOnly &&
    (trigger.ruleTypeIds.length > 0 ||
      trigger.actionGroups.length > 0 ||
      trigger.messageFilter.trim() !== '');
  const { ruleNamePattern, ruleNames, ruleTags } = trigger;
  const showSeverity = !readOnly || trigger.severities.length > 0;
  const canPickRules = allowsRuleSelection(trigger);
  const savedRuleFilters = [ruleNamePattern.trim(), ...ruleNames, ...ruleTags].filter(Boolean);
  const showRules = canPickRules || savedRuleFilters.length > 0;
  const rulesLabel = !canPickRules
    ? savedRuleFilters.join(', ')
    : ruleNamePattern.trim() && ruleNames.length === 0 && ruleTags.length === 0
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
      ariaLabel={canPickRules ? triggerLabels.anyRule : rulesLabel}
      label={rulesLabel}
      testSubject="automationRulePicker"
    >
      {() => <RulePicker trigger={trigger} onChange={onChange} />}
    </PillPopover>
  );

  const ruleTypesPill = (
    <MultiSelectPill
      ariaLabel={alertFilterLabels.anyRuleType}
      label={ruleTypeLabel(trigger.ruleTypeIds, ruleTypes ?? [])}
      values={trigger.ruleTypeIds}
      options={(ruleTypes ?? []).map(({ id, name }) => ({ value: id, label: name }))}
      onChange={(ruleTypeIds) => onChange(withRuleTypes(trigger, ruleTypeIds, ruleTypes))}
      searchPlaceholder={alertFilterLabels.searchRuleTypes}
      emptyMessage={isRuleTypesError ? alertFilterLabels.ruleTypesLoadError : undefined}
      testSubject="automationAlertRuleTypes"
      ebtAction={NIGHTSHIFT_EBT_ACTIONS.SELECT_AUTOMATION_RULE_TYPE}
      readOnly={readOnly}
    />
  );

  return (
    <FormattedMessage
      id="xpack.nightshift.automations.flyout.alertTriggerDescription"
      defaultMessage="<lead>When an alert</lead> <text>from</text> {source} {hasRules, select, true {<text>matching</text> {rules} } other {}}{hasRuleTypes, select, true {<text>of type</text> {ruleTypes} } other {}}<text>changes to</text> {active}"
      values={{
        lead: (chunks) => (
          <EuiText size="s">
            <strong>{chunks}</strong>
          </EuiText>
        ),
        text: (chunks) => <EuiText size="s">{chunks}</EuiText>,
        hasRules: String(showRules),
        source,
        rules,
        hasRuleTypes: String(showRuleTypes),
        ruleTypes: ruleTypesPill,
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
            {showActionGroups && (
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{alertFilterLabels.inActionGroup}</EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <MultiSelectPill
                    ariaLabel={alertFilterLabels.anyActionGroup}
                    label={actionGroupLabel(trigger.actionGroups, actionGroupOptions)}
                    values={trigger.actionGroups}
                    options={actionGroupOptions}
                    onChange={(actionGroups) => onChange({ ...trigger, actionGroups })}
                    searchPlaceholder={alertFilterLabels.searchActionGroups}
                    testSubject="automationAlertActionGroups"
                    ebtAction={NIGHTSHIFT_EBT_ACTIONS.SELECT_AUTOMATION_ACTION_GROUP}
                    readOnly={readOnly}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
            {showReason && (
              <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
                <EuiFlexItem grow={false}>
                  <EuiText size="s">{alertFilterLabels.withReason}</EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <MessageFilterPill
                    value={trigger.messageFilter}
                    isRegex={trigger.messageFilterRegex}
                    onChange={(filter) => onChange({ ...trigger, ...filter })}
                    emptyLabel={alertFilterLabels.anyReason}
                    containsPlaceholder={alertFilterLabels.reasonContains}
                    regexPlaceholder={alertFilterLabels.reasonMatches}
                    testSubject="automationAlertReason"
                    regexEbtAction={NIGHTSHIFT_EBT_ACTIONS.TOGGLE_AUTOMATION_REASON_REGEX}
                    // Keep an unsupported filter editable, so it can be cleared.
                    isDisabled={!reasonSupported && !trigger.messageFilter.trim()}
                    readOnly={readOnly}
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
          </Sentence>
          {classicOnlyError && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="danger" role="alert">
                {classicOnlyError}
              </EuiText>
            </>
          )}
          {reasonError && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="danger" role="alert">
                {reasonError}
              </EuiText>
            </>
          )}
          {showReasonUnsupported && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="subdued" data-test-subj="automationAlertReasonUnsupported">
                {alertFilterLabels.reasonUnsupported(reasonRuleTypeNames)}
              </EuiText>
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
          {showFilterHelp && (
            <>
              <EuiSpacer size="s" />
              <EuiText size="xs" color="subdued">
                {alertFilterLabels.help}
              </EuiText>
            </>
          )}
        </>
      )}
    </FormattedMessage>
  );
};
