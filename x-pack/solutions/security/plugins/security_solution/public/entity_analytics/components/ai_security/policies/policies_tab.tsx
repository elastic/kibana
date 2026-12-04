/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiButton,
  EuiCallOut,
  EuiComboBox,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiTitle,
  EuiToolTip,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  getApprovedFromTags,
  getPolicy,
  getPolicyRiskScore,
  normalisePolicyValues,
  type AiPolicyDefinition,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  PolicyFinding,
  PolicyPreviewResponse,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import {
  usePolicies,
  usePolicyCoverage,
  usePolicyFindings,
  usePolicyPreview,
  usePolicyRevision,
} from '../hooks/use_policies';
import type { PolicyFocus } from './policy_focus';
import type { PolicyState } from './policies_api';
import { FindingRiskBadge } from './finding_risk_badge';
import * as i18n from './translations';

export const POLICIES_TEST_IDS = {
  tab: 'aiSecurityPolicies',
  row: (id: string) => `aiSecurityPolicy-${id}`,
  values: (id: string) => `aiSecurityPolicyValues-${id}`,
  preview: (id: string) => `aiSecurityPolicyPreview-${id}`,
  publish: (id: string) => `aiSecurityPolicyPublish-${id}`,
  toggle: (id: string) => `aiSecurityPolicyToggle-${id}`,
  finding: (key: string) => `aiSecurityPolicyFinding-${key}`,
} as const;

/** The severity badge colour: a reviewer finds it, and it says how much a finding of the policy weighs. */
const SEVERITY_COLOR: Record<string, 'default' | 'warning' | 'danger' | 'accent'> = {
  low: 'default',
  medium: 'warning',
  high: 'accent',
  critical: 'danger',
};

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** Findings grouped for display: a Claude Code conversation holds its tool calls, and a launch stands alone. */
const groupFindings = (findings: readonly PolicyFinding[]) => {
  const groups = new Map<string, PolicyFinding[]>();
  findings.forEach((finding) => {
    const key = finding.conversationId
      ? `conversation:${finding.conversationId}`
      : `action:${finding.actionKey}`;
    groups.set(key, [...(groups.get(key) ?? []), finding]);
  });
  return [...groups.entries()].map(([key, items]) => ({ key, items }));
};

const findingTitle = (finding: PolicyFinding): string =>
  finding.source === 'claude_code'
    ? i18n.TOOL_CALL(finding.toolName ?? 'Tool')
    : `${i18n.LAUNCH} · ${finding.tool ?? ''}`;

/** The findings of a policy grouped by the revision that first matched them, newest revision first. */
const byRevision = (findings: readonly PolicyFinding[]) =>
  [...new Set(findings.map(({ revision }) => revision))]
    .sort((a, b) => b - a)
    .map((revision) => ({
      revision,
      items: findings.filter((finding) => finding.revision === revision),
    }));

const COLUMN = { lifecycle: 120, risk: 200, open: 48 } as const;

const FindingsList = ({
  findings,
  onOpenFinding,
}: {
  findings: readonly PolicyFinding[];
  onOpenFinding: (finding: PolicyFinding) => void;
}) =>
  findings.length === 0 ? (
    <EuiText size="s" color="subdued">
      {i18n.NO_FINDINGS}
    </EuiText>
  ) : (
    <>
      {byRevision(findings).map(({ revision, items }) => (
        <div key={revision} data-test-subj={`aiSecurityFindingsRevision-${revision}`}>
          <EuiPanel
            color="subdued"
            hasShadow={false}
            borderRadius="none"
            paddingSize="s"
            css={{ marginTop: 8 }}
          >
            <EuiText size="xs">
              <strong>{i18n.REVISION_GROUP(revision, items.length)}</strong>
              {items.some(({ stillMatches }) => !stillMatches) &&
                ` · ${i18n.FINDINGS_RECOVERED(
                  items.filter(({ stillMatches }) => !stillMatches).length
                )}`}
            </EuiText>
          </EuiPanel>
          {items.map((finding) => (
            <EuiFlexGroup
              key={finding.actionKey}
              gutterSize="m"
              alignItems="center"
              responsive={false}
              css={{ padding: '8px 12px', borderBottom: '1px solid rgba(105, 112, 125, 0.2)' }}
              data-test-subj={POLICIES_TEST_IDS.finding(finding.actionKey)}
            >
              <EuiFlexItem css={{ minWidth: 0 }}>
                <EuiText size="s">
                  <strong>{findingTitle(finding)}</strong>
                  {finding.account ? ` ${i18n.THROUGH_ACCOUNT(finding.account)}` : ''}
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {finding.outcome && finding.outcome !== 'unknown'
                    ? finding.outcome
                    : i18n.OUTCOME_UNKNOWN}
                  {finding.conversationId
                    ? ` · ${i18n.CONVERSATION(finding.conversationId.slice(0, 8), 1)}`
                    : ''}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ width: COLUMN.lifecycle }}>
                <EuiText size="xs" color={finding.stillMatches ? 'default' : 'subdued'}>
                  {finding.stillMatches ? i18n.MATCHES_NOW : i18n.NO_LONGER_MATCHES}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ width: COLUMN.risk }}>
                {finding.stillMatches ? <FindingRiskBadge finding={finding} /> : null}
              </EuiFlexItem>
              <EuiFlexItem grow={false} css={{ width: COLUMN.open, alignItems: 'flex-end' }}>
                <EuiLink
                  onClick={() => onOpenFinding(finding)}
                  aria-label={i18n.OPEN_FINDING_ARIA(findingTitle(finding))}
                >
                  {i18n.OPEN_FINDING}
                </EuiLink>
              </EuiFlexItem>
            </EuiFlexGroup>
          ))}
        </div>
      ))}
    </>
  );

const PreviewResult = ({ preview }: { preview: PolicyPreviewResponse }) => (
  <>
    <EuiText size="xs" color="subdued">
      {i18n.PREVIEW_WINDOW}
    </EuiText>
    {preview.truncated && (
      <EuiText size="xs" color="warning">
        {i18n.PREVIEW_TRUNCATED}
      </EuiText>
    )}
    <EuiSpacer size="xs" />
    {(['match', 'approved', 'cannot_evaluate'] as const).map((evaluation) => (
      <div key={evaluation} data-test-subj={`aiSecurityPreview-${evaluation}`}>
        <EuiText size="s">
          <strong>
            {i18n.EVALUATION_LABEL(evaluation)}: {preview.counts[evaluation]}
          </strong>
        </EuiText>
        {preview.actions
          .filter((action) => action.evaluation === evaluation)
          .slice(0, 8)
          .map((action) => (
            <EuiText size="xs" color="subdued" key={`${evaluation}-${action.actionKey}`}>
              {action.time ? new Date(action.time).toLocaleString() : '-'} ·{' '}
              {action.toolName ?? action.tool ?? ''}{' '}
              {action.account ? i18n.THROUGH_ACCOUNT(action.account) : ''}
            </EuiText>
          ))}
      </div>
    ))}
  </>
);

/** The approved values a policy held at one revision, from the engine's change history. */
const RevisionValues = ({
  definition,
  revision,
  current,
}: {
  definition: AiPolicyDefinition;
  revision: number;
  current: number | undefined;
}) => {
  const snapshot = usePolicyRevision(definition.id, revision);
  return (
    <EuiCallOut
      size="s"
      iconType="clock"
      announceOnMount
      title={
        snapshot.data
          ? i18n.REVISION_VALUES_TITLE(
              revision,
              getApprovedFromTags(snapshot.data.metadata.tags).join(', ') || i18n.NONE,
              snapshot.data.updated_at ? new Date(snapshot.data.updated_at).toLocaleString() : '-'
            )
          : snapshot.isLoading
          ? ''
          : i18n.REVISION_VALUES_MISSING(revision)
      }
      data-test-subj={`aiSecurityPolicyRevisionValues-${definition.id}`}
    >
      {revision === current ? i18n.REVISION_IS_CURRENT : null}
    </EuiCallOut>
  );
};

const PolicyRow = ({
  definition,
  state,
  findings,
  couldNotEvaluate,
  onOpenFinding,
  publish,
  toggle,
  publishing,
  toggling,
  focus,
}: {
  focus?: PolicyFocus;
  definition: AiPolicyDefinition;
  state: PolicyState;
  findings: readonly PolicyFinding[];
  couldNotEvaluate: number | undefined;
  onOpenFinding: (finding: PolicyFinding) => void;
  publish: (approved: readonly string[]) => Promise<unknown>;
  toggle: (enabled: boolean) => void;
  publishing: boolean;
  toggling: boolean;
}) => {
  const [values, setValues] = useState<readonly string[] | undefined>();
  const [published, setPublished] = useState<number | undefined>();
  const preview = usePolicyPreview();
  const edited = values ?? state.approved;
  const dirty = !same(normalisePolicyValues(definition.valueKind, edited), state.approved);
  const options = useMemo(() => edited.map((label) => ({ label })), [edited]);
  const rule = state.rule;
  // A link from an action opens this policy: its approved values, with those of one revision when it names one.
  const [valuesOpen, setValuesOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const focused = focus?.policyId === definition.id ? focus : undefined;
  useEffect(() => {
    if (!focused) return;
    setValuesOpen(true);
    rowRef.current?.scrollIntoView?.({ block: 'center' });
  }, [focused]);
  return (
    <EuiPanel
      hasBorder
      paddingSize="m"
      panelRef={rowRef}
      color={focused ? 'primary' : undefined}
      data-test-subj={POLICIES_TEST_IDS.row(definition.id)}
    >
      {/* The title and the switch share a baseline. Under them: what it reads, its severity and revision, then its latest run. */}
      <EuiFlexGroup gutterSize="m" alignItems="baseline" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="xs">
            <h3>{definition.name}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiSwitch
            label={rule?.enabled ? i18n.POLICY_ON : i18n.POLICY_OFF}
            checked={!!rule?.enabled}
            disabled={!rule || toggling}
            onChange={(event) => toggle(event.target.checked)}
            data-test-subj={POLICIES_TEST_IDS.toggle(definition.id)}
          />
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        {definition.purpose}
      </EuiText>
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="s" responsive={false} wrap alignItems="center">
        <EuiFlexItem grow={false}>
          <EuiToolTip content={i18n.SEVERITY_WHY(getPolicyRiskScore(definition.severity))}>
            <EuiBadge
              color={SEVERITY_COLOR[definition.severity] ?? 'hollow'}
              tabIndex={0}
              data-test-subj={`aiSecurityPolicySeverity-${definition.id}`}
            >
              {i18n.SEVERITY(definition.severity)}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={i18n.REVISION_NOTE}>
            <EuiText
              size="xs"
              color="subdued"
              tabIndex={0}
              data-test-subj={`aiSecurityPolicyRevision-${definition.id}`}
            >
              {[
                definition.sources.map((source) => i18n.SOURCE_NAME(source)).join(', '),
                rule ? i18n.REVISION(rule.version) : undefined,
              ]
                .filter(Boolean)
                .join(' · ')}
            </EuiText>
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="xs" />
      <EuiFlexGroup gutterSize="m" responsive={false} wrap alignItems="center">
        <EuiFlexItem grow={false}>
          <EuiText size="xs" color="subdued">
            {state.lastRun
              ? i18n.LAST_RAN(new Date(state.lastRun.at).toLocaleString())
              : i18n.NEVER_RAN}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiText size="xs" data-test-subj={`aiSecurityPolicyFindings-${definition.id}`}>
            <strong>
              {i18n.FINDINGS_NOW(findings.filter(({ stillMatches }) => stillMatches).length)}
            </strong>
            {findings.some(({ stillMatches }) => !stillMatches) &&
              ` · ${i18n.FINDINGS_RECOVERED(
                findings.filter(({ stillMatches }) => !stillMatches).length
              )}`}
          </EuiText>
        </EuiFlexItem>
        {!!couldNotEvaluate && (
          <EuiFlexItem grow={false}>
            <EuiToolTip content={i18n.COULD_NOT_EVALUATE_WHY}>
              <EuiText
                size="xs"
                color="subdued"
                tabIndex={0}
                data-test-subj={`aiSecurityPolicyUnevaluable-${definition.id}`}
              >
                {i18n.COULD_NOT_EVALUATE(couldNotEvaluate)}
              </EuiText>
            </EuiToolTip>
          </EuiFlexItem>
        )}
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiAccordion
        id={`policy-${definition.id}`}
        buttonContent={i18n.EDIT_VALUES}
        forceState={valuesOpen ? 'open' : 'closed'}
        onToggle={setValuesOpen}
      >
        <EuiSpacer size="s" />
        {focused?.revision !== undefined && (
          <>
            <RevisionValues
              definition={definition}
              revision={focused.revision}
              current={rule?.version}
            />
            <EuiSpacer size="s" />
          </>
        )}
        <EuiComboBox
          fullWidth
          aria-label={definition.valuesLabel}
          placeholder={
            definition.valueKind === 'domain'
              ? i18n.VALUES_PLACEHOLDER_DOMAIN
              : i18n.VALUES_PLACEHOLDER_TOOL
          }
          selectedOptions={options}
          onCreateOption={(value) => setValues([...edited, value])}
          onChange={(selected) => setValues(selected.map(({ label }) => label))}
          noSuggestions
          data-test-subj={POLICIES_TEST_IDS.values(definition.id)}
        />
        <EuiSpacer size="s" />
        <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              isLoading={preview.isLoading}
              onClick={() => preview.mutate({ policyId: definition.id, approved: edited })}
              data-test-subj={POLICIES_TEST_IDS.preview(definition.id)}
            >
              {i18n.PREVIEW_BUTTON}
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              isDisabled={!dirty}
              isLoading={publishing}
              onClick={async () => {
                const updated = (await publish(
                  normalisePolicyValues(definition.valueKind, edited)
                )) as { version?: number } | undefined;
                setValues(undefined);
                setPublished(updated?.version);
              }}
              data-test-subj={POLICIES_TEST_IDS.publish(definition.id)}
            >
              {i18n.PUBLISH_BUTTON}
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs" color="subdued">
              {published && !dirty ? i18n.PUBLISHED(published) : !dirty ? i18n.UNCHANGED : ''}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
        {preview.data && (
          <>
            <EuiSpacer size="s" />
            <PreviewResult preview={preview.data} />
          </>
        )}
      </EuiAccordion>
      <EuiSpacer size="s" />
      <EuiAccordion
        id={`findings-${definition.id}`}
        buttonContent={i18n.FINDINGS_TITLE}
        initialIsOpen={findings.length > 0 && findings.length <= 6}
      >
        <EuiSpacer size="s" />
        <FindingsList findings={findings} onOpenFinding={onOpenFinding} />
      </EuiAccordion>
    </EuiPanel>
  );
};

/** The Policies tab: each policy with its revision, last run, findings and what it couldn't evaluate. */
export const PoliciesTab = ({
  onOpenFinding,
  focus,
}: {
  onOpenFinding: (finding: PolicyFinding) => void;
  focus?: PolicyFocus;
}) => {
  const { policies, isLoading, isError, setUp, publish, toggle } = usePolicies();
  const findings = usePolicyFindings();
  const coverage = usePolicyCoverage(policies);
  if (isLoading) return <EuiLoadingSpinner size="l" />;
  if (isError || !policies) return <KbnDangerCallout announceOnMount title={i18n.LOAD_ERROR} />;
  if (policies.some(({ rule }) => !rule)) {
    return (
      <EuiEmptyPrompt
        iconType="shield"
        title={<h2>{i18n.SET_UP_TITLE}</h2>}
        body={<p>{i18n.SET_UP_BODY}</p>}
        actions={
          <EuiButton
            fill
            isLoading={setUp.isLoading}
            onClick={() => setUp.mutate()}
            data-test-subj="aiSecurityPoliciesSetUp"
          >
            {i18n.SET_UP_BUTTON}
          </EuiButton>
        }
      />
    );
  }
  return (
    <div data-test-subj={POLICIES_TEST_IDS.tab}>
      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiTitle size="s">
            <h3>{i18n.POLICIES_TITLE}</h3>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiToolTip content={i18n.DETECT_ONLY_TOOLTIP}>
            <EuiBadge color="hollow" tabIndex={0}>
              {i18n.DETECT_ONLY}
            </EuiBadge>
          </EuiToolTip>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        {i18n.POLICIES_DESCRIPTION}
      </EuiText>
      <EuiSpacer size="m" />
      {policies.map((state) => {
        const definition = getPolicy(state.policyId);
        if (!definition) return null;
        return (
          <React.Fragment key={state.policyId}>
            <PolicyRow
              definition={definition}
              state={state}
              findings={(findings.data?.findings ?? []).filter(
                ({ policyId }) => policyId === state.policyId
              )}
              couldNotEvaluate={coverage.data?.[state.policyId]?.counts.cannot_evaluate}
              onOpenFinding={onOpenFinding}
              publish={(approved) => publish.mutateAsync({ policyId: state.policyId, approved })}
              toggle={(enabled) => toggle.mutate({ policyId: state.policyId, enabled })}
              publishing={publish.isLoading}
              toggling={toggle.isLoading}
              focus={focus}
            />
            <EuiSpacer size="m" />
          </React.Fragment>
        );
      })}
    </div>
  );
};
