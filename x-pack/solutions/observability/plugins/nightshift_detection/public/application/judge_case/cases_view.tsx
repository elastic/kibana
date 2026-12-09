/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiBadge,
  EuiCodeBlock,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type { IdentityNoneReason } from '../../../common/identity';
import type {
  IdentityReplay,
  IdentityScenarioResult,
  JudgeCaseReplayEntry,
  JudgeCaseReplayResponse,
} from '../../../common/judge_case_replay';

const STATUS_COLOR = {
  found: 'success',
  empty: 'default',
  error: 'danger',
  skipped: 'warning',
} as const;

const STATUSES = ['found', 'empty', 'error', 'skipped'] as const;

// TEMPORARY (debugging view until #2080): colors of the comparison with normal.
const BASELINE_COLOR = {
  above_normal: 'danger',
  within_normal: 'success',
  warming_up: 'warning',
  not_compared: 'default',
} as const;

const NONE_REASON_TEXT: Record<IdentityNoneReason, string> = {
  no_owner: 'No event holds this series.',
  pending_owner: 'A pending event holds this series, so nothing is reopened or continued.',
  not_breached: 'The signal is not a breach.',
  stale_bucket:
    'The signal is older than the last observation of this series, so nothing is reopened.',
  supporting_cannot_reopen: 'A supporting signal never reopens an inactive event.',
  unknown_status: 'An event holds this series with a status identity does not know.',
};

/** The reason of a `none`, in a few words, for the badge. */
const NONE_REASON_SHORT: Record<IdentityNoneReason, string> = {
  no_owner: 'no event',
  pending_owner: 'pending event',
  not_breached: 'not a breach',
  stale_bucket: 'stale bucket',
  supporting_cannot_reopen: 'supporting signal',
  unknown_status: 'unknown status',
};

/** What the engine does with the signal, in words, and the badge that says it. */
const getVerdict = ({
  result,
}: IdentityScenarioResult): {
  label: string;
  color: 'success' | 'primary' | 'warning' | 'default';
  explanation: string;
} => {
  switch (result.outcome) {
    case 'continue':
      return {
        label: 'Continues the event',
        color: 'success',
        explanation: `The signal updates its member of the event: value ${result.patch.value ?? 'unchanged (older bucket)'}, peak ${result.patch.peak_value}.`,
      };
    case 'new_episode':
      return result.held
        ? {
            label: 'Held by dismissal',
            color: 'warning',
            explanation: `The event was dismissed, so the caller must not open an episode until the dismissal hold decides. Recorded values: ${JSON.stringify(
              result.values
            )}.`,
          }
        : {
            label: 'Opens a new episode',
            color: 'primary',
            explanation: 'The event was inactive, so it starts a new episode of the same event.',
          };
    case 'none':
      return {
        label: `No event action · ${NONE_REASON_SHORT[result.reason]}`,
        color: 'default',
        explanation: NONE_REASON_TEXT[result.reason],
      };
  }
};

/**
 * One scenario, drawn like a case row: the situation on the left, what the engine does on the
 * right, and the details when the row opens.
 */
interface ScenarioRowProps {
  scenario: IdentityScenarioResult;
}

function ScenarioRow({ scenario }: ScenarioRowProps) {
  const accordionId = useGeneratedHtmlId({
    prefix: 'nightshiftDetectionInspectorIdentityScenario',
  });
  const { result, given } = scenario;
  const verdict = getVerdict(scenario);

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
          <EuiFlexItem grow={false}>
            <EuiText size="s">{scenario.scenario}</EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIcon type="sortRight" color="subdued" aria-hidden="true" />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiBadge color={verdict.color}>{verdict.label}</EuiBadge>
          </EuiFlexItem>
          {result.outcome !== 'none' && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="hollow">
                {result.event.event_id} · {result.event.status}
              </EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
      }
      paddingSize="s"
    >
      <EuiDescriptionList
        compressed
        type="column"
        listItems={[
          { title: 'What happens', description: verdict.explanation },
          {
            title: 'Events given',
            description:
              given.length === 0
                ? 'None: no event holds the series.'
                : given.map((line) => <div key={line}>{line}</div>),
          },
          {
            title: 'Returned',
            description: result.outcome === 'none' ? `none · ${result.reason}` : result.outcome,
          },
        ]}
      />
    </EuiAccordion>
  );
}

/** A fingerprint or source id is one long token: wrap it instead of widening the page. */
const wrapLongValues = css({ overflowWrap: 'anywhere' });

/** Temporary: what `resolveIdentity` returns for the signal against synthetic events. */
interface IdentityScenariosProps {
  identity: IdentityReplay;
}

function IdentityScenarios({ identity }: IdentityScenariosProps) {
  const { series, scenarios } = identity;
  // The groups, in the order their first scenario comes.
  const groups = [...new Set(scenarios.map(({ group }) => group))].map((group) => ({
    group,
    items: scenarios.filter((scenario) => scenario.group === group),
  }));

  return (
    <div data-test-subj="nightshiftDetectionInspectorIdentity">
      <EuiText size="s">
        <strong>What the engine does with this signal</strong>
      </EuiText>
      <EuiText size="xs" color="subdued">
        For each row, this signal is checked as if its series already belonged to an event in that
        state. The signal is the same every time and only the event changes, so the rows are
        what-ifs, not a timeline.
      </EuiText>
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued" css={wrapLongValues}>
        <p>
          Signal: {series.status} · {series.role} · value {series.value ?? 'none'}
          <br />
          Series: {series.strategy} · source {series.source_id ?? 'none'} · fingerprint{' '}
          {series.fingerprint}
          <br />
          group_hash {series.group_hash}
        </p>
      </EuiText>
      {groups.map(({ group, items }) => (
        <React.Fragment key={group}>
          <EuiSpacer size="m" />
          <EuiTitle size="xxs">
            <h4>{group}</h4>
          </EuiTitle>
          <EuiSpacer size="xs" />
          {items.map((scenario) => (
            <ScenarioRow key={scenario.scenario} scenario={scenario} />
          ))}
        </React.Fragment>
      ))}
      <EuiSpacer size="m" />
    </div>
  );
}

interface CaseEntryViewProps {
  entry: JudgeCaseReplayEntry;
}

function CaseEntryView({ entry }: CaseEntryViewProps) {
  const accordionId = useGeneratedHtmlId({ prefix: 'nightshiftDetectionInspectorCase' });
  const heading = (
    <EuiText size="s">
      <strong>{entry.title}</strong> ·{' '}
      {entry.age_minutes === undefined ? 'age unknown' : `${entry.age_minutes} min old`}
      {entry.baseline && (
        <>
          {' · '}
          <EuiBadge
            color={BASELINE_COLOR[entry.baseline.comparison]}
            data-test-subj="nightshiftDetectionInspectorCaseBaseline"
          >
            {entry.baseline.comparison}
          </EuiBadge>{' '}
          {entry.baseline.reason}
        </>
      )}
    </EuiText>
  );

  if ('error' in entry) {
    return (
      <div data-test-subj="nightshiftDetectionInspectorCase">
        {heading}
        <EuiText size="xs" color="danger">
          {entry.error}
        </EuiText>
      </div>
    );
  }

  const {
    case: { signal },
    diagnostics: { budget, omitted, skipped_evidence: skippedEvidence },
  } = entry;
  const omittedTotal = Object.values(omitted).reduce((sum, count) => sum + count, 0);
  const skippedTotal = Object.values(skippedEvidence).reduce((sum, count) => sum + count, 0);

  return (
    <div data-test-subj="nightshiftDetectionInspectorCase">
      <EuiAccordion
        id={accordionId}
        arrowDisplay="right"
        buttonContent={heading}
        extraAction={
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false} wrap>
            {STATUSES.map((status) => (
              <EuiFlexItem grow={false} key={status}>
                <EuiBadge color={STATUS_COLOR[status]}>
                  {status} {entry.evidence_status[status]}
                </EuiBadge>
              </EuiFlexItem>
            ))}
            {signal.status === 'no_data' && (
              <EuiFlexItem grow={false}>
                <EuiBadge color="hollow">no_data</EuiBadge>
              </EuiFlexItem>
            )}
            <EuiFlexItem grow={false}>
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj="nightshiftDetectionInspectorCaseSize"
              >
                {entry.size_chars} chars · evidence {budget.evidence_chars}/
                {budget.max_evidence_chars}
                {budget.over_budget ? ' · over budget' : ''} · omitted {omittedTotal} · evidence
                skipped {skippedTotal}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        paddingSize="s"
      >
        {entry.identity && <IdentityScenarios identity={entry.identity} />}
        <EuiCodeBlock language="json" fontSize="s" paddingSize="s" isCopyable>
          {JSON.stringify(entry.case, null, 2)}
        </EuiCodeBlock>
      </EuiAccordion>
    </div>
  );
}

/** The replayed cases: per signal its title and age, its evidence counts and size, and the case as JSON. */
interface CasesViewProps {
  result: JudgeCaseReplayResponse;
}

export function CasesView({ result }: CasesViewProps) {
  const { cases, reader } = result;

  return (
    <div data-test-subj="nightshiftDetectionInspectorCases">
      <KbnInfoCallout
        size="s"
        title="Evidence is read with your own access: indices you can't read come back as errors or empty."
      />
      <EuiSpacer size="s" />
      <EuiText size="xs" color="subdued">
        Evidence queries started {reader.started} of {reader.max_queries}, {reader.skipped} skipped
        for the cap
      </EuiText>
      <EuiSpacer size="s" />
      {cases.length === 0 ? (
        <EuiText size="s" color="subdued">
          <p>The space has no stored signals.</p>
        </EuiText>
      ) : (
        cases.map((entry, index) => (
          <React.Fragment key={`${entry.group_hash}:${entry.bucket_start}:${index}`}>
            <CaseEntryView entry={entry} />
            <EuiSpacer size="s" />
          </React.Fragment>
        ))
      )}
    </div>
  );
}
