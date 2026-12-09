/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiText, EuiToolTip } from '@elastic/eui';
import { css } from '@emotion/css';
import { i18n } from '@kbn/i18n';
import React from 'react';
import { ConfidenceMeter } from '../knowledge/wiki/confidence_indicator';
import {
  CONFIDENCE_ORDER,
  confidenceLabel,
  type RecordConfidence,
  type RecordConfidenceLevel,
} from './confidence';
import { FilterDropdown, type FilterDropdownOption } from './filter_dropdown';
import { HeaderBadge } from './header_badges';

export const CONFIDENCE_FILTER_LABEL = i18n.translate(
  'xpack.nightshift.recordConfidence.filterLabel',
  { defaultMessage: 'Confidence' }
);

/** "High ▮▮▮" with the reasons on hover, as on a wiki entry. For a team or service record. */
export const RecordConfidenceIndicator = ({
  confidence,
  testSubject = 'nightshiftRecordConfidence',
  variant = 'inline',
}: {
  confidence: RecordConfidence;
  testSubject?: string;
  /** `badge`: a flyout header's hollow badge, "▮▯ Low confidence". */
  variant?: 'inline' | 'badge';
}) => {
  const label = confidenceLabel(confidence.level);
  const title = i18n.translate('xpack.nightshift.recordConfidence.tooltipTitle', {
    defaultMessage: '{level} confidence',
    values: { level: label },
  });
  if (variant === 'badge') {
    return (
      <HeaderBadge
        icon={<ConfidenceMeter level={confidence.level} />}
        label={title}
        tooltip={confidence.reasons.join(' · ')}
        testSubject={testSubject}
        data-confidence={confidence.level}
      />
    );
  }
  return (
    <EuiToolTip content={confidence.reasons.join(' · ')} title={title}>
      <span
        tabIndex={0}
        data-test-subj={testSubject}
        data-confidence={confidence.level}
        className={css`
          display: inline-flex;
          align-items: center;
          gap: 6px;
          cursor: help;
          white-space: nowrap;
        `}
      >
        <ConfidenceMeter level={confidence.level} />
        <EuiText size="s" component="span">
          {label}
        </EuiText>
      </span>
    </EuiToolTip>
  );
};

/** The Confidence filter's options, High to Low, with how many rows each has. */
export const confidenceOptions = (
  rows: ReadonlyArray<{ confidence: { level: RecordConfidenceLevel } }>
): FilterDropdownOption[] =>
  CONFIDENCE_ORDER.map((level) => ({
    value: level,
    label: confidenceLabel(level),
    count: rows.filter((row) => row.confidence.level === level).length,
    icon: <ConfidenceMeter level={level} />,
  }));

/**
 * Confidence as a multi-select in the shared filter dropdown, inside the filter bar's one group:
 * `confidence=low,medium` in the URL.
 */
export const ConfidenceFilter = ({
  rows,
  selected,
  onChange,
  testSubject,
}: {
  rows: ReadonlyArray<{ confidence: { level: RecordConfidenceLevel } }>;
  selected: RecordConfidenceLevel[];
  onChange: (changes: { confidence: string | undefined }) => void;
  testSubject: string;
}) => {
  const apply = (next: string[]) =>
    onChange({ confidence: next.length > 0 ? next.join(',') : undefined });
  return (
    <FilterDropdown
      multiple
      bare
      label={CONFIDENCE_FILTER_LABEL}
      options={confidenceOptions(rows)}
      values={selected}
      onChangeMany={apply}
      onClear={() => apply([])}
      testSubject={testSubject}
    />
  );
};
