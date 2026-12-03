/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import {
  EuiAvatar,
  EuiBadge,
  EuiButton,
  EuiButtonEmpty,
  EuiCallOut,
  EuiCheckbox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiFlyoutResizable,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type {
  AutoSetupAutomation,
  AutoSetupChange,
  AutoSetupOutput,
  AutoSetupRule,
} from '@kbn/nightshift-investigations-plugin/common';
import {
  useApplyAutoSetup,
  useAutoSetup,
  type ExistingRule,
  type ItemResult,
} from '../../data/auto_setup/use_auto_setup';
import { useInvestigationQuotas } from '../../data/run_quotas/use_investigation_quotas';

const labels = {
  title: i18n.translate('xpack.nightshift.autoSetup.title', { defaultMessage: 'Auto-setup' }),
  analyzing: i18n.translate('xpack.nightshift.autoSetup.analyzing', {
    defaultMessage: 'Analyzing your project. This can take up to two minutes.',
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
  summaryTitle: i18n.translate('xpack.nightshift.autoSetup.summaryTitle', {
    defaultMessage: 'Nightshift suggests',
  }),
  summary: ({
    automations,
    rules,
    change,
    current,
    suggested,
  }: {
    automations: number;
    rules: number;
    change: 'increase' | 'decrease' | 'keep';
    current: string;
    suggested: string;
  }) =>
    i18n.translate('xpack.nightshift.autoSetup.summary', {
      defaultMessage:
        'Add {automations} automations, add {rules} alert rules, and {change, select, increase {increase} decrease {decrease} other {keep}} the investigation limits from {current} to {suggested} per day.',
      values: { automations, rules, change, current, suggested },
    }),
  why: i18n.translate('xpack.nightshift.autoSetup.why', { defaultMessage: 'Why' }),
  benefit: i18n.translate('xpack.nightshift.autoSetup.benefit', { defaultMessage: 'Benefit' }),
  basedOn: i18n.translate('xpack.nightshift.autoSetup.basedOn', { defaultMessage: 'Based on' }),
  runsWhen: (rules: string) =>
    i18n.translate('xpack.nightshift.autoSetup.runsWhen', {
      defaultMessage: 'Runs when {rules} fire',
      values: { rules },
    }),
  runsOn: (preset: string, time: string) =>
    i18n.translate('xpack.nightshift.autoSetup.runsOn', {
      defaultMessage: 'Runs {preset} at {time}',
      values: { preset, time },
    }),
  runsPerDay: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.runsPerDay', {
      defaultMessage: 'Up to {count, plural, one {# run} other {# runs}} per day',
      values: { count },
    }),
  reviewTitle: i18n.translate('xpack.nightshift.autoSetup.reviewTitle', {
    defaultMessage: 'Review setup',
  }),
  addAutomations: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.addAutomations', {
      defaultMessage: 'Add {count, plural, one {# automation} other {# automations}}',
      values: { count },
    }),
  addRules: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.addRules', {
      defaultMessage: 'Add {count, plural, one {# alert rule} other {# alert rules}}',
      values: { count },
    }),
  updateItems: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.updateItems', {
      defaultMessage: 'Update {count, plural, one {# item} other {# items}}',
      values: { count },
    }),
  disableItems: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.disableItems', {
      defaultMessage: 'Disable {count, plural, one {# item} other {# items}}',
      values: { count },
    }),
  removeItems: (count: number) =>
    i18n.translate('xpack.nightshift.autoSetup.removeItems', {
      defaultMessage: 'Remove {count, plural, one {# item} other {# items}}',
      values: { count },
    }),
  limitsChange: (change: 'increase' | 'decrease' | 'keep', current: string, suggested: string) =>
    i18n.translate('xpack.nightshift.autoSetup.limitsChange', {
      defaultMessage:
        '{change, select, increase {Increase} decrease {Decrease} other {Keep}} the investigation limits from {current} to {suggested} per day',
      values: { change, current, suggested },
    }),
  changes: i18n.translate('xpack.nightshift.autoSetup.changes', {
    defaultMessage: 'Changes to your setup',
  }),
  actionCreate: i18n.translate('xpack.nightshift.autoSetup.actionCreate', {
    defaultMessage: 'Create',
  }),
  actionUpdate: i18n.translate('xpack.nightshift.autoSetup.actionUpdate', {
    defaultMessage: 'Update',
  }),
  actionDisable: i18n.translate('xpack.nightshift.autoSetup.actionDisable', {
    defaultMessage: 'Disable',
  }),
  actionRemove: i18n.translate('xpack.nightshift.autoSetup.actionRemove', {
    defaultMessage: 'Remove',
  }),
  updated: i18n.translate('xpack.nightshift.autoSetup.updated', { defaultMessage: 'Updated' }),
  disabled: i18n.translate('xpack.nightshift.autoSetup.disabled', { defaultMessage: 'Disabled' }),
  removed: i18n.translate('xpack.nightshift.autoSetup.removed', { defaultMessage: 'Removed' }),
  threshold: (from: string, to: number) =>
    i18n.translate('xpack.nightshift.autoSetup.thresholdChange', {
      defaultMessage: 'Threshold {from} → {to}',
      values: { from, to },
    }),
  window: (from: string, to: string) =>
    i18n.translate('xpack.nightshift.autoSetup.windowChange', {
      defaultMessage: 'Window {from} → {to}',
      values: { from, to },
    }),
  dailyLimit: (from: string, to: number) =>
    i18n.translate('xpack.nightshift.autoSetup.dailyLimitChange', {
      defaultMessage: 'Daily limit {from} → {to}',
      values: { from, to },
    }),
  promptUpdated: i18n.translate('xpack.nightshift.autoSetup.promptUpdated', {
    defaultMessage: 'Prompt updated',
  }),
  queryUpdated: i18n.translate('xpack.nightshift.autoSetup.queryUpdated', {
    defaultMessage: 'Query updated',
  }),
  watches: (index: string) =>
    i18n.translate('xpack.nightshift.autoSetup.watches', {
      defaultMessage: 'Watches {index}',
      values: { index },
    }),
  firesAbove: (threshold: number, window: string) =>
    i18n.translate('xpack.nightshift.autoSetup.firesAbove', {
      defaultMessage: 'Fires above {threshold} matches in {window}',
      values: { threshold, window },
    }),
  limitsValues: (automatic: number, manual: number, total: number) =>
    i18n.translate('xpack.nightshift.autoSetup.limitsValues', {
      defaultMessage: 'Automatic {automatic}, manual {manual}, total {total} per day',
      values: { automatic, manual, total },
    }),
  apply: i18n.translate('xpack.nightshift.autoSetup.apply', { defaultMessage: 'Apply' }),
  kindRule: i18n.translate('xpack.nightshift.autoSetup.kindRule', {
    defaultMessage: 'Alert rule',
  }),
  kindAutomation: i18n.translate('xpack.nightshift.autoSetup.kindAutomation', {
    defaultMessage: 'Automation',
  }),
  open: i18n.translate('xpack.nightshift.autoSetup.open', { defaultMessage: 'Open' }),
  close: i18n.translate('xpack.nightshift.autoSetup.close', { defaultMessage: 'Close' }),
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

interface Entry<T> {
  checked: boolean;
  value: T;
}

const patchAt = <T,>(list: Array<Entry<T>>, index: number, checked: boolean) =>
  list.map((entry, i) => (i === index ? { ...entry, checked } : entry));

const ResultBadge = ({
  result,
  successLabel = labels.created,
}: {
  result?: ItemResult;
  successLabel?: string;
}) => {
  if (!result) return null;
  if (result.status === 'success') {
    return (
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiBadge color="success">{successLabel}</EuiBadge>
        </EuiFlexItem>
        {result.href && (
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconType="external"
              href={result.href}
              target="_blank"
              data-test-subj="nightshiftAutoSetupOpen"
            >
              {labels.open}
            </EuiButtonEmpty>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
    );
  }
  if (result.status === 'skipped') {
    return <EuiBadge color="warning">{labels.skipped(result.message)}</EuiBadge>;
  }
  return <EuiBadge color="danger">{labels.failed(result.message)}</EuiBadge>;
};

const Detail = ({ icon, label, children }: { icon: string; label: string; children: string }) => (
  <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type={icon} color="subdued" aria-hidden={true} />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s">
        <strong>{label}:</strong> {children}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const SuggestionCard = ({
  id,
  icon,
  title,
  checked,
  result,
  why,
  benefit,
  basedOn,
  props,
  tag,
  successLabel,
  onChange,
}: {
  id: string;
  icon: string;
  title: string;
  checked: boolean;
  result?: ItemResult;
  tag?: string;
  successLabel?: string;
  why: string;
  benefit: string;
  basedOn: string[];
  props: string[];
  onChange: (checked: boolean) => void;
}) => (
  <EuiPanel hasBorder paddingSize="l" css={{ marginTop: 16 }}>
    <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiAvatar name={title} iconType={icon} color="subdued" size="l" />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiCheckbox
          id={id}
          data-test-subj={`nightshiftAutoSetup-${id}`}
          label={title}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
      </EuiFlexItem>
      {tag && !result && (
        <EuiFlexItem grow={false}>
          <EuiBadge color="primary">{tag}</EuiBadge>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <ResultBadge result={result} successLabel={successLabel} />
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiSpacer size="m" />
    <Detail icon="question" label={labels.why}>
      {why}
    </Detail>
    <EuiSpacer size="s" />
    <Detail icon="sparkles" label={labels.benefit}>
      {benefit}
    </Detail>
    <EuiSpacer size="s" />
    <Detail icon="database" label={labels.basedOn}>
      {basedOn.join(', ')}
    </Detail>
    <EuiSpacer size="m" />
    <EuiFlexGroup gutterSize="s" wrap responsive={false}>
      {props.map((text) => (
        <EuiFlexItem key={text} grow={false}>
          <EuiBadge color="hollow">{text}</EuiBadge>
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  </EuiPanel>
);

const SectionTitle = ({ icon, title }: { icon: string; title: string }) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type={icon} aria-hidden={true} />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiTitle size="xs">
        <h3>{title}</h3>
      </EuiTitle>
    </EuiFlexItem>
  </EuiFlexGroup>
);

const automationProps = ({
  triggerKind,
  ruleNames,
  schedulePreset,
  time,
  dailyDispatchLimit,
}: AutoSetupAutomation) => [
  triggerKind === 'alert'
    ? labels.runsWhen(ruleNames.join(', '))
    : labels.runsOn(schedulePreset, time),
  labels.runsPerDay(dailyDispatchLimit),
];

const ruleProps = ({ index, threshold, timeWindowSize, timeWindowUnit }: AutoSetupRule) => [
  labels.watches(index),
  labels.firesAbove(threshold, `${timeWindowSize}${timeWindowUnit}`),
];

interface AutomationSummary {
  id: string;
  runtime?: { dailyDispatchLimit?: number | null };
}

const ACTION_VIEW = {
  edit: { icon: 'pencil', tag: () => labels.actionUpdate, done: () => labels.updated },
  disable: { icon: 'eyeClosed', tag: () => labels.actionDisable, done: () => labels.disabled },
  delete: { icon: 'trash', tag: () => labels.actionRemove, done: () => labels.removed },
} as const;

const changeProps = (
  change: AutoSetupChange,
  existing: { rules: ExistingRule[]; automations: AutomationSummary[] }
): string[] => {
  if (change.action !== 'edit') return [];
  if (change.kind === 'rule') {
    const { params } = existing.rules.find(({ id }) => id === change.id) ?? {};
    return [
      ...(change.threshold === undefined
        ? []
        : [labels.threshold(String(params?.threshold?.[0] ?? '?'), change.threshold)]),
      ...(change.timeWindowSize === undefined && change.timeWindowUnit === undefined
        ? []
        : [
            labels.window(
              `${params?.timeWindowSize ?? '?'}${params?.timeWindowUnit ?? ''}`,
              `${change.timeWindowSize ?? params?.timeWindowSize ?? '?'}${
                change.timeWindowUnit ?? params?.timeWindowUnit ?? ''
              }`
            ),
          ]),
      ...(change.esQuery === undefined ? [] : [labels.queryUpdated]),
    ];
  }
  const current = existing.automations.find(({ id }) => id === change.id);
  return [
    ...(change.dailyDispatchLimit === undefined
      ? []
      : [
          labels.dailyLimit(
            String(current?.runtime?.dailyDispatchLimit ?? '?'),
            change.dailyDispatchLimit
          ),
        ]),
    ...(change.promptTemplate === undefined ? [] : [labels.promptUpdated]),
  ];
};

const toCurrentLimits = (
  limits?: Record<
    'automatic_investigation' | 'manual_investigation' | 'total_investigation',
    number | null
  >
) => {
  if (!limits) return undefined;
  const { automatic_investigation: automatic, manual_investigation: manual } = limits;
  const { total_investigation: total } = limits;
  if (automatic === null || manual === null || total === null) return undefined;
  return { automatic, manual, total };
};

const Summary = ({
  suggestions,
  current,
  isReview,
}: {
  suggestions: AutoSetupOutput;
  current?: { automatic: number; manual: number; total: number };
  isReview: boolean;
}) => {
  const { quotas, changes } = suggestions;
  const suggested = `${quotas.automatic_investigation}/${quotas.manual_investigation}/${quotas.total_investigation}`;
  const suggestedSum =
    quotas.automatic_investigation + quotas.manual_investigation + quotas.total_investigation;
  const currentSum = current ? current.automatic + current.manual + current.total : suggestedSum;
  const change =
    suggestedSum > currentSum ? 'increase' : suggestedSum < currentSum ? 'decrease' : 'keep';
  const currentText = current
    ? `${current.automatic}/${current.manual}/${current.total}`
    : suggested;
  const countOf = (action: AutoSetupChange['action']) =>
    changes.filter((item) => item.action === action).length;
  const parts = [
    [suggestions.automations.length, labels.addAutomations],
    [suggestions.rules.length, labels.addRules],
    [countOf('edit'), labels.updateItems],
    [countOf('disable'), labels.disableItems],
    [countOf('delete'), labels.removeItems],
  ] as const;
  const sentence = isReview
    ? `${[
        ...parts.flatMap(([count, format]) => (count > 0 ? [format(count)] : [])),
        labels.limitsChange(change, currentText, suggested),
      ]
        .map((part, index) => (index === 0 ? part : part.charAt(0).toLowerCase() + part.slice(1)))
        .join(', ')}.`
    : labels.summary({
        automations: suggestions.automations.length,
        rules: suggestions.rules.length,
        change,
        current: currentText,
        suggested,
      });

  return (
    <EuiPanel
      color="subdued"
      hasShadow={false}
      paddingSize="l"
      data-test-subj="nightshiftAutoSetupSummary"
    >
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiAvatar
            name={isReview ? labels.reviewTitle : labels.summaryTitle}
            iconType="sparkles"
            color="plain"
            size="xl"
          />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h3>{isReview ? labels.reviewTitle : labels.summaryTitle}</h3>
          </EuiTitle>
          <EuiSpacer size="xs" />
          <EuiText size="s">{sentence}</EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

const Suggestions = ({
  suggestions,
  isReview,
  existing,
  onClose,
}: {
  suggestions: AutoSetupOutput;
  isReview: boolean;
  existing: { rules: ExistingRule[]; automations: AutomationSummary[] };
  onClose: () => void;
}) => {
  const { apply, results, isApplying } = useApplyAutoSetup();
  const { data: quotaData } = useInvestigationQuotas();
  const [rules, setRules] = useState(() =>
    suggestions.rules.map((value): Entry<AutoSetupRule> => ({ checked: true, value }))
  );
  const [automations, setAutomations] = useState(() =>
    suggestions.automations.map((value): Entry<AutoSetupAutomation> => ({ checked: true, value }))
  );
  const [changes, setChanges] = useState(() =>
    suggestions.changes.map((value): Entry<AutoSetupChange> => ({ checked: true, value }))
  );
  const [quotasChecked, setQuotasChecked] = useState(true);
  const { quotas } = suggestions;

  const isPending = (key: string) => results[key]?.status !== 'success';
  const isDone =
    Object.keys(results).length > 0 &&
    !isApplying &&
    rules.every(({ checked }, i) => !checked || !isPending(`rule:${i}`)) &&
    automations.every(({ checked }, i) => !checked || !isPending(`automation:${i}`)) &&
    changes.every(({ checked }, i) => !checked || !isPending(`change:${i}`)) &&
    (!quotasChecked || !isPending('quotas'));

  const onApply = () => {
    if (isApplying) return;
    apply({
      rules: rules.flatMap(({ checked, value }, i) =>
        checked && isPending(`rule:${i}`) ? [{ key: `rule:${i}`, rule: value }] : []
      ),
      automations: automations.flatMap(({ checked, value }, i) =>
        checked && isPending(`automation:${i}`)
          ? [{ key: `automation:${i}`, automation: value }]
          : []
      ),
      changes: changes.flatMap(({ checked, value }, i) =>
        checked && isPending(`change:${i}`) ? [{ key: `change:${i}`, change: value }] : []
      ),
      quotas: quotasChecked && isPending('quotas') ? quotas : undefined,
      uncreatedRuleNames: rules.flatMap(({ checked, value }, i) =>
        checked || !isPending(`rule:${i}`) ? [] : [value.name]
      ),
    });
  };

  return (
    <>
      <EuiFlyoutBody>
        <Summary
          suggestions={suggestions}
          current={toCurrentLimits(quotaData?.limits)}
          isReview={isReview}
        />

        {changes.length > 0 && (
          <>
            <EuiSpacer size="xl" />
            <SectionTitle icon="pencil" title={labels.changes} />
            {changes.map(({ checked, value }, i) => (
              <SuggestionCard
                key={`change:${i}`}
                id={`change-${i}`}
                icon={ACTION_VIEW[value.action].icon}
                title={`${
                  value.kind === 'rule' ? labels.kindRule : labels.kindAutomation
                }: ${value.name}`}
                tag={ACTION_VIEW[value.action].tag()}
                successLabel={ACTION_VIEW[value.action].done()}
                checked={checked}
                result={results[`change:${i}`]}
                why={value.rationale}
                benefit={value.benefit}
                basedOn={value.basedOn}
                props={changeProps(value, existing)}
                onChange={(next) => setChanges(patchAt(changes, i, next))}
              />
            ))}
          </>
        )}

        <EuiSpacer size="xl" />
        <SectionTitle icon="bolt" title={labels.automations} />
        {automations.length === 0 && <EuiText size="s">{labels.none}</EuiText>}
        {automations.map(({ checked, value }, i) => (
          <SuggestionCard
            key={`automation:${i}`}
            id={`automation-${i}`}
            icon={value.triggerKind === 'alert' ? 'bell' : 'clock'}
            title={value.name}
            tag={labels.actionCreate}
            checked={checked}
            result={results[`automation:${i}`]}
            why={value.rationale}
            benefit={value.benefit}
            basedOn={value.basedOn}
            props={automationProps(value)}
            onChange={(next) => setAutomations(patchAt(automations, i, next))}
          />
        ))}

        <EuiSpacer size="xl" />
        <SectionTitle icon="bell" title={labels.rules} />
        {rules.length === 0 && <EuiText size="s">{labels.none}</EuiText>}
        {rules.map(({ checked, value }, i) => (
          <SuggestionCard
            key={`rule:${i}`}
            id={`rule-${i}`}
            icon="warning"
            title={value.name}
            tag={labels.actionCreate}
            checked={checked}
            result={results[`rule:${i}`]}
            why={value.rationale}
            benefit={value.benefit}
            basedOn={value.basedOn}
            props={ruleProps(value)}
            onChange={(next) => setRules(patchAt(rules, i, next))}
          />
        ))}

        <EuiSpacer size="xl" />
        <SuggestionCard
          id="quotas"
          icon="visGauge"
          title={labels.limits}
          tag={labels.actionUpdate}
          successLabel={labels.updated}
          checked={quotasChecked}
          result={results.quotas}
          why={quotas.rationale}
          benefit={quotas.benefit}
          basedOn={quotas.basedOn}
          props={[
            labels.limitsValues(
              quotas.automatic_investigation,
              quotas.manual_investigation,
              quotas.total_investigation
            ),
          ]}
          onChange={setQuotasChecked}
        />

        <EuiSpacer size="xl" />
        <SectionTitle icon="database" title={labels.sampled} />
        <EuiSpacer size="s" />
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
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        {isDone ? (
          <EuiButton fill onClick={onClose} data-test-subj="nightshiftAutoSetupClose">
            {labels.close}
          </EuiButton>
        ) : (
          <EuiButton
            fill
            isLoading={isApplying}
            onClick={onApply}
            data-test-subj="nightshiftAutoSetupApply"
          >
            {labels.apply}
          </EuiButton>
        )}
      </EuiFlyoutFooter>
    </>
  );
};

export const AutoSetupFlyout = ({ onClose }: { onClose: () => void }) => {
  const { suggestions, isReview, existing, error } = useAutoSetup();

  return (
    <EuiFlyoutResizable
      onClose={onClose}
      size="l"
      aria-labelledby="nightshiftAutoSetupTitle"
      data-test-subj="nightshiftAutoSetupFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id="nightshiftAutoSetupTitle">{isReview ? labels.reviewTitle : labels.title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      {suggestions ? (
        <Suggestions
          suggestions={suggestions}
          isReview={isReview}
          existing={existing}
          onClose={onClose}
        />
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
