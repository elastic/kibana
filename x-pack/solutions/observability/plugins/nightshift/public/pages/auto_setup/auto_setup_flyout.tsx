/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiCallOut,
  EuiCheckbox,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFlyoutResizable,
  EuiFormRow,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  AutoSetupAutomation,
  AutoSetupOutput,
  AutoSetupRule,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  useApplyAutoSetup,
  useAutoSetup,
  type AutoSetupConnector,
  type ItemResult,
} from '../../data/auto_setup/use_auto_setup';

const labels = {
  title: i18n.translate('xpack.nightshift.autoSetup.title', { defaultMessage: 'Auto-setup' }),
  analyzing: i18n.translate('xpack.nightshift.autoSetup.analyzing', {
    defaultMessage: 'Analyzing your cluster. This can take up to two minutes.',
  }),
  errorTitle: i18n.translate('xpack.nightshift.autoSetup.errorTitle', {
    defaultMessage: 'Auto-setup failed',
  }),
  sampled: i18n.translate('xpack.nightshift.autoSetup.sampled', {
    defaultMessage: 'Sampled data (sensitive values are redacted)',
  }),
  noSamples: i18n.translate('xpack.nightshift.autoSetup.noSamples', {
    defaultMessage: 'No data streams were sampled.',
  }),
  samples: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.samples', {
      defaultMessage: '{count} samples',
      values: { count },
    }),
  automations: i18n.translate('xpack.nightshift.autoSetup.automations', {
    defaultMessage: 'Automations',
  }),
  rules: i18n.translate('xpack.nightshift.autoSetup.rules', { defaultMessage: 'Alert rules' }),
  limits: i18n.translate('xpack.nightshift.autoSetup.limits', {
    defaultMessage: 'Investigation limits (replaces the current limits)',
  }),
  none: i18n.translate('xpack.nightshift.autoSetup.none', { defaultMessage: 'No suggestions.' }),
  name: i18n.translate('xpack.nightshift.autoSetup.name', { defaultMessage: 'Name' }),
  prompt: i18n.translate('xpack.nightshift.autoSetup.prompt', { defaultMessage: 'Prompt' }),
  reasoningMode: i18n.translate('xpack.nightshift.autoSetup.reasoningMode', {
    defaultMessage: 'Reasoning mode',
  }),
  connector: i18n.translate('xpack.nightshift.autoSetup.connector', {
    defaultMessage: 'Connector',
  }),
  noConnector: i18n.translate('xpack.nightshift.autoSetup.noConnector', {
    defaultMessage: 'Create a connector first',
  }),
  trigger: i18n.translate('xpack.nightshift.autoSetup.trigger', { defaultMessage: 'Trigger' }),
  alertRules: i18n.translate('xpack.nightshift.autoSetup.alertRules', {
    defaultMessage: 'Alert rule names (comma separated)',
  }),
  schedule: i18n.translate('xpack.nightshift.autoSetup.schedule', { defaultMessage: 'Schedule' }),
  time: i18n.translate('xpack.nightshift.autoSetup.time', { defaultMessage: 'Time (HH:mm)' }),
  dailyDispatchLimit: i18n.translate('xpack.nightshift.autoSetup.dailyDispatchLimit', {
    defaultMessage: 'Daily dispatch limit',
  }),
  timeoutSeconds: i18n.translate('xpack.nightshift.autoSetup.timeoutSeconds', {
    defaultMessage: 'Timeout (seconds)',
  }),
  dedupeWindowSeconds: i18n.translate('xpack.nightshift.autoSetup.dedupeWindowSeconds', {
    defaultMessage: 'Dedupe window (seconds)',
  }),
  overlapPolicy: i18n.translate('xpack.nightshift.autoSetup.overlapPolicy', {
    defaultMessage: 'Overlap policy',
  }),
  index: i18n.translate('xpack.nightshift.autoSetup.index', { defaultMessage: 'Index' }),
  query: i18n.translate('xpack.nightshift.autoSetup.query', {
    defaultMessage: 'Query (Query DSL)',
  }),
  threshold: i18n.translate('xpack.nightshift.autoSetup.threshold', {
    defaultMessage: 'Fires above this many matches',
  }),
  windowSize: i18n.translate('xpack.nightshift.autoSetup.windowSize', {
    defaultMessage: 'Time window size',
  }),
  automatic: i18n.translate('xpack.nightshift.autoSetup.automatic', {
    defaultMessage: 'Automatic investigations per day',
  }),
  manual: i18n.translate('xpack.nightshift.autoSetup.manual', {
    defaultMessage: 'Manual investigations per day',
  }),
  total: i18n.translate('xpack.nightshift.autoSetup.total', {
    defaultMessage: 'Total investigations per day',
  }),
  apply: i18n.translate('xpack.nightshift.autoSetup.apply', { defaultMessage: 'Apply' }),
  created: i18n.translate('xpack.nightshift.autoSetup.created', { defaultMessage: 'Created' }),
  failed: (message: string) =>
    i18n.translate('xpack.nightshift.autoSetup.failed', {
      defaultMessage: 'Failed: {message}',
      values: { message },
    }),
  skipped: (rule: string) =>
    i18n.translate('xpack.nightshift.autoSetup.skipped', {
      defaultMessage: 'Skipped: rule "{rule}" failed',
      values: { rule },
    }),
};

const modeOptions = [
  { value: 'investigate', text: 'investigate' },
  { value: 'observe', text: 'observe' },
];
const overlapOptions = [
  { value: 'drop', text: 'drop' },
  { value: 'cancel_in_progress', text: 'cancel_in_progress' },
  { value: 'queue', text: 'queue' },
];
const presetOptions = [
  { value: 'hourly', text: 'hourly' },
  { value: 'daily', text: 'daily' },
  { value: 'weekly', text: 'weekly' },
];

interface Entry<T> {
  checked: boolean;
  value: T;
}

const patchAt = <T,>(list: Array<Entry<T>>, index: number, patch: Partial<Entry<T>>) =>
  list.map((entry, i) => (i === index ? { ...entry, ...patch } : entry));

const patchValue = <T,>(list: Array<Entry<T>>, index: number, patch: Partial<T>) =>
  list.map((entry, i) => (i === index ? { ...entry, value: { ...entry.value, ...patch } } : entry));

const ResultBadge = ({ result }: { result?: ItemResult }) => {
  if (!result) return null;
  if (result.status === 'success') return <EuiBadge color="success">{labels.created}</EuiBadge>;
  if (result.status === 'skipped') {
    return <EuiBadge color="warning">{labels.skipped(result.message)}</EuiBadge>;
  }
  return <EuiBadge color="danger">{labels.failed(result.message)}</EuiBadge>;
};

const ItemHeader = ({
  id,
  checked,
  disabled,
  label,
  result,
  onChange,
}: {
  id: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  result?: ItemResult;
  onChange: (checked: boolean) => void;
}) => (
  <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiCheckbox
        id={id}
        data-test-subj={`nightshiftAutoSetup-${id}`}
        label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <ResultBadge result={result} />
    </EuiFlexItem>
  </EuiFlexGroup>
);

const NumberField = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) => (
  <EuiFormRow label={label} display="rowCompressed">
    <EuiFieldNumber
      data-test-subj="nightshiftNumberFieldFieldNumber"
      compressed
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  </EuiFormRow>
);

const AutomationFields = ({
  automation,
  onChange,
}: {
  automation: AutoSetupAutomation;
  onChange: (patch: Partial<AutoSetupAutomation>) => void;
}) => {
  const [ruleNamesText, setRuleNamesText] = useState(automation.ruleNames.join(', '));
  return (
    <>
      <EuiFormRow label={labels.name} fullWidth>
        <EuiFieldText
          data-test-subj="nightshiftAutomationFieldsFieldText"
          compressed
          fullWidth
          value={automation.name}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </EuiFormRow>
      <EuiFormRow label={labels.prompt} fullWidth>
        <EuiTextArea
          data-test-subj="nightshiftAutomationFieldsTextArea"
          compressed
          fullWidth
          rows={3}
          value={automation.promptTemplate}
          onChange={(event) => onChange({ promptTemplate: event.target.value })}
        />
      </EuiFormRow>
      <EuiFlexGroup gutterSize="s">
        <EuiFlexItem>
          <EuiFormRow label={labels.reasoningMode}>
            <EuiSelect
              data-test-subj="nightshiftAutomationFieldsSelect"
              compressed
              options={modeOptions}
              value={automation.reasoningMode}
              onChange={(event) =>
                onChange({
                  reasoningMode: event.target.value === 'observe' ? 'observe' : 'investigate',
                })
              }
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiFormRow label={labels.overlapPolicy}>
            <EuiSelect
              data-test-subj="nightshiftAutomationFieldsSelect"
              compressed
              options={overlapOptions}
              value={automation.overlapPolicy}
              onChange={(event) => {
                const { value } = event.target;
                onChange({
                  overlapPolicy:
                    value === 'cancel_in_progress' || value === 'queue' ? value : 'drop',
                });
              }}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      {automation.triggerKind === 'alert' ? (
        <EuiFormRow label={labels.alertRules} fullWidth>
          <EuiFieldText
            data-test-subj="nightshiftAutomationFieldsFieldText"
            compressed
            fullWidth
            value={ruleNamesText}
            onChange={(event) => {
              setRuleNamesText(event.target.value);
              onChange({
                ruleNames: event.target.value
                  .split(',')
                  .map((name) => name.trim())
                  .filter(Boolean),
              });
            }}
          />
        </EuiFormRow>
      ) : (
        <EuiFlexGroup gutterSize="s">
          <EuiFlexItem>
            <EuiFormRow label={labels.schedule}>
              <EuiSelect
                data-test-subj="nightshiftAutomationFieldsSelect"
                compressed
                options={presetOptions}
                value={automation.schedulePreset}
                onChange={(event) => {
                  const { value } = event.target;
                  onChange({
                    schedulePreset: value === 'hourly' || value === 'weekly' ? value : 'daily',
                  });
                }}
              />
            </EuiFormRow>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiFormRow label={labels.time}>
              <EuiFieldText
                data-test-subj="nightshiftAutomationFieldsFieldText"
                compressed
                value={automation.time}
                onChange={(event) => onChange({ time: event.target.value })}
              />
            </EuiFormRow>
          </EuiFlexItem>
        </EuiFlexGroup>
      )}
      <EuiFlexGroup gutterSize="s">
        <EuiFlexItem>
          <NumberField
            label={labels.dailyDispatchLimit}
            value={automation.dailyDispatchLimit}
            onChange={(dailyDispatchLimit) => onChange({ dailyDispatchLimit })}
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <NumberField
            label={labels.timeoutSeconds}
            value={automation.timeoutSeconds}
            onChange={(timeoutSeconds) => onChange({ timeoutSeconds })}
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <NumberField
            label={labels.dedupeWindowSeconds}
            value={automation.dedupeWindowSeconds}
            onChange={(dedupeWindowSeconds) => onChange({ dedupeWindowSeconds })}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
    </>
  );
};

const RuleFields = ({
  rule,
  onChange,
}: {
  rule: AutoSetupRule;
  onChange: (patch: Partial<AutoSetupRule>) => void;
}) => (
  <>
    <EuiFormRow label={labels.name} fullWidth>
      <EuiFieldText
        data-test-subj="nightshiftRuleFieldsFieldText"
        compressed
        fullWidth
        value={rule.name}
        onChange={(event) => onChange({ name: event.target.value })}
      />
    </EuiFormRow>
    <EuiFormRow label={labels.index} fullWidth>
      <EuiFieldText
        data-test-subj="nightshiftRuleFieldsFieldText"
        compressed
        fullWidth
        value={rule.index}
        onChange={(event) => onChange({ index: event.target.value })}
      />
    </EuiFormRow>
    <EuiFormRow label={labels.query} fullWidth>
      <EuiTextArea
        data-test-subj="nightshiftRuleFieldsTextArea"
        compressed
        fullWidth
        rows={3}
        value={rule.esQuery}
        onChange={(event) => onChange({ esQuery: event.target.value })}
      />
    </EuiFormRow>
    <EuiFlexGroup gutterSize="s">
      <EuiFlexItem>
        <NumberField
          label={labels.threshold}
          value={rule.threshold}
          onChange={(threshold) => onChange({ threshold })}
        />
      </EuiFlexItem>
      <EuiFlexItem>
        <NumberField
          label={labels.windowSize}
          value={rule.timeWindowSize}
          onChange={(timeWindowSize) => onChange({ timeWindowSize })}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  </>
);

const Suggestions = ({
  suggestions,
  connectors,
}: {
  suggestions: AutoSetupOutput;
  connectors: AutoSetupConnector[];
}) => {
  const { apply, results, isApplying } = useApplyAutoSetup();
  const [rules, setRules] = useState(() =>
    suggestions.rules.map((value): Entry<AutoSetupRule> => ({ checked: true, value }))
  );
  const [automations, setAutomations] = useState(() =>
    suggestions.automations.map((value): Entry<AutoSetupAutomation & { connectorId: string }> => ({
      checked: connectors.length > 0,
      value: { ...value, connectorId: connectors[0]?.id ?? '' },
    }))
  );
  const [quotas, setQuotas] = useState<Entry<AutoSetupOutput['quotas']>>({
    checked: true,
    value: suggestions.quotas,
  });

  const isPending = (key: string) => results[key]?.status !== 'success';

  const onApply = () => {
    if (isApplying) return;
    apply({
      rules: rules.flatMap(({ checked, value }, i) =>
        checked && isPending(`rule:${i}`) ? [{ key: `rule:${i}`, rule: value }] : []
      ),
      automations: automations.flatMap(({ checked, value }, i) =>
        checked && isPending(`automation:${i}`)
          ? [{ key: `automation:${i}`, automation: value, connectorId: value.connectorId }]
          : []
      ),
      quotas: quotas.checked && isPending('quotas') ? quotas.value : undefined,
      uncreatedRuleNames: rules.flatMap(({ checked, value }, i) =>
        checked || !isPending(`rule:${i}`) ? [] : [value.name]
      ),
    });
  };

  return (
    <>
      <EuiFlyoutBody>
        <EuiTitle size="xs">
          <h3>{labels.sampled}</h3>
        </EuiTitle>
        <EuiText size="s" data-test-subj="nightshiftAutoSetupSampled">
          {suggestions.sampled.length === 0 ? (
            labels.noSamples
          ) : (
            <ul>
              {suggestions.sampled.map(({ dataStream, count }) => (
                <li key={dataStream}>
                  {dataStream}: {labels.samples(count)}
                </li>
              ))}
            </ul>
          )}
        </EuiText>

        <EuiSpacer />
        <EuiTitle size="xs">
          <h3>{labels.automations}</h3>
        </EuiTitle>
        {automations.length === 0 && <EuiText size="s">{labels.none}</EuiText>}
        {automations.map(({ checked, value }, i) => (
          <EuiPanel key={`automation:${i}`} hasBorder paddingSize="s" css={{ marginTop: 8 }}>
            <ItemHeader
              id={`automation-${i}`}
              checked={checked}
              disabled={connectors.length === 0}
              label={value.name}
              result={results[`automation:${i}`]}
              onChange={(next) => setAutomations(patchAt(automations, i, { checked: next }))}
            />
            {connectors.length === 0 ? (
              <EuiText size="xs" color="danger">
                {labels.noConnector}
              </EuiText>
            ) : (
              connectors.length > 1 && (
                <EuiFormRow label={labels.connector}>
                  <EuiSelect
                    data-test-subj="nightshiftSuggestionsSelect"
                    compressed
                    options={connectors.map(({ id, name }) => ({ value: id, text: name }))}
                    value={value.connectorId}
                    onChange={(event) =>
                      setAutomations(
                        patchValue(automations, i, { connectorId: event.target.value })
                      )
                    }
                  />
                </EuiFormRow>
              )
            )}
            <AutomationFields
              automation={value}
              onChange={(patch) =>
                setAutomations(
                  patchValue<AutoSetupAutomation & { connectorId: string }>(automations, i, patch)
                )
              }
            />
          </EuiPanel>
        ))}

        <EuiSpacer />
        <EuiTitle size="xs">
          <h3>{labels.rules}</h3>
        </EuiTitle>
        {rules.length === 0 && <EuiText size="s">{labels.none}</EuiText>}
        {rules.map(({ checked, value }, i) => (
          <EuiPanel key={`rule:${i}`} hasBorder paddingSize="s" css={{ marginTop: 8 }}>
            <ItemHeader
              id={`rule-${i}`}
              checked={checked}
              label={value.name}
              result={results[`rule:${i}`]}
              onChange={(next) => setRules(patchAt(rules, i, { checked: next }))}
            />
            <RuleFields rule={value} onChange={(patch) => setRules(patchValue(rules, i, patch))} />
          </EuiPanel>
        ))}

        <EuiSpacer />
        <EuiTitle size="xs">
          <h3>{labels.limits}</h3>
        </EuiTitle>
        <EuiPanel hasBorder paddingSize="s" css={{ marginTop: 8 }}>
          <ItemHeader
            id="quotas"
            checked={quotas.checked}
            label={labels.limits}
            result={results.quotas}
            onChange={(checked) => setQuotas({ ...quotas, checked })}
          />
          <EuiFlexGroup gutterSize="s">
            <EuiFlexItem>
              <NumberField
                label={labels.automatic}
                value={quotas.value.automatic_investigation}
                onChange={(automatic_investigation) =>
                  setQuotas({ ...quotas, value: { ...quotas.value, automatic_investigation } })
                }
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <NumberField
                label={labels.manual}
                value={quotas.value.manual_investigation}
                onChange={(manual_investigation) =>
                  setQuotas({ ...quotas, value: { ...quotas.value, manual_investigation } })
                }
              />
            </EuiFlexItem>
            <EuiFlexItem>
              <NumberField
                label={labels.total}
                value={quotas.value.total_investigation}
                onChange={(total_investigation) =>
                  setQuotas({ ...quotas, value: { ...quotas.value, total_investigation } })
                }
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiButton
          fill
          isLoading={isApplying}
          onClick={onApply}
          data-test-subj="nightshiftAutoSetupApply"
        >
          {labels.apply}
        </EuiButton>
      </EuiFlyoutFooter>
    </>
  );
};

export const AutoSetupFlyout = ({ onClose }: { onClose: () => void }) => {
  const { suggestions, connectors, error } = useAutoSetup();

  return (
    <EuiFlyoutResizable
      onClose={onClose}
      size="l"
      aria-labelledby="nightshiftAutoSetupTitle"
      data-test-subj="nightshiftAutoSetupFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id="nightshiftAutoSetupTitle">{labels.title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      {suggestions ? (
        <Suggestions suggestions={suggestions} connectors={connectors} />
      ) : (
        <EuiFlyoutBody>
          {error ? (
            <EuiCallOut announceOnMount title={labels.errorTitle} color="danger" iconType="error">
              {error}
            </EuiCallOut>
          ) : (
            <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiLoadingSpinner size="l" />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText>{labels.analyzing}</EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </EuiFlyoutBody>
      )}
    </EuiFlyoutResizable>
  );
};
