/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiAccordion,
  EuiBadge,
  EuiCodeBlock,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { KbnInfoCallout } from '@kbn/ui-callout';
import type {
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
