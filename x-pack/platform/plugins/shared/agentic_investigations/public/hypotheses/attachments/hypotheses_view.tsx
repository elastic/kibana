/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import {
  EuiAccordion,
  EuiBadge,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiSpacer,
  EuiText,
  useEuiFontSize,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { TimeAwareMarkdown } from '@kbn/agentic-investigations-common';
import { FormattedMessage } from '@kbn/i18n-react';
import type {
  Hypothesis,
  HypothesisCheck,
  HypothesisCheckOutcome,
  HypothesisStatus,
  InvestigationHypotheses,
} from '../../../common/hypotheses/hypotheses';
import { EvidenceView } from '../../evidence/evidence_view';
import {
  BLIND_SPOT_LABEL,
  HYPOTHESIS_CHECK_OUTCOME_LABELS,
  HYPOTHESIS_SECTION_LABELS,
  HYPOTHESIS_STATUS_LABELS,
  likelyCauseLabel,
} from './translations';
import type {
  InvestigationAttachmentContentProps,
  InvestigationAttachmentVariant,
} from '../../investigation_attachments';

const NO_HYPOTHESES = i18n.translate('xpack.agenticInvestigations.hypotheses.attachments.empty', {
  defaultMessage: 'No hypotheses recorded yet.',
});

const HYPOTHESIS_LABEL = i18n.translate('xpack.agenticInvestigations.hypotheses.candidateLabel', {
  defaultMessage: 'Hypothesis:',
});

const NO_REASON = i18n.translate('xpack.agenticInvestigations.hypotheses.noReason', {
  defaultMessage: 'No reasoning recorded yet.',
});

const HYPOTHESIS_STATUS_ICONS: Record<Exclude<HypothesisStatus, 'investigating'>, string> = {
  dismissed: 'dashedCircle',
  confirmed: 'checkCircle',
};

const HypothesisStatusIcon = ({ status }: { status: HypothesisStatus }) =>
  status === 'investigating' ? (
    <EuiLoadingSpinner
      size="s"
      aria-label={HYPOTHESIS_STATUS_LABELS[status]}
      data-test-subj={`investigationHypothesisStatus-${status}`}
    />
  ) : (
    <EuiIcon
      type={HYPOTHESIS_STATUS_ICONS[status]}
      color="text"
      title={HYPOTHESIS_STATUS_LABELS[status]}
      data-test-subj={`investigationHypothesisStatus-${status}`}
    />
  );

type HypothesisDetailProps = Pick<Hypothesis, 'reason' | 'evidence' | 'checks' | 'unknowns'>;

/** The confidence as what it means, with the number first: "**90%** likely the cause". */
export const LikelyCause = ({ confidence }: { confidence: number }): React.ReactElement => (
  <EuiText size="s" data-test-subj="investigationHypothesisLikelyCause">
    <FormattedMessage
      id="xpack.agenticInvestigations.hypotheses.likelyCauseEmphasized"
      defaultMessage="{confidence} likely the cause"
      values={{ confidence: <strong>{Math.round(confidence * 100)}%</strong> }}
    />
  </EuiText>
);

const DetailSection = ({
  title,
  testSubj,
  children,
}: {
  title: string;
  testSubj: string;
  children: React.ReactNode;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const { fontSize, lineHeight } = useEuiFontSize('xs');
  return (
    // Sections share this class, so only a section that follows another is spaced from it.
    <section
      data-test-subj={testSubj}
      css={css`
        & + & {
          margin-block-start: ${euiTheme.size.l};
        }
      `}
    >
      <h4
        css={css`
          font-size: ${fontSize};
          line-height: ${lineHeight};
          margin: 0;
          color: ${euiTheme.colors.textDisabled};
          font-weight: ${euiTheme.font.weight.semiBold};
          text-transform: uppercase;
          letter-spacing: 0.04em;
        `}
      >
        {title}
      </h4>
      <EuiSpacer size="s" />
      {children}
    </section>
  );
};

/** Rows separated by a thin rule, as in a list of checks or blind spots. */
const Rows = ({
  testSubj,
  children,
}: {
  testSubj: string;
  children: React.ReactNode;
}): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  return (
    <ul
      data-test-subj={testSubj}
      css={css`
        > li + li {
          margin-block-start: ${euiTheme.size.s};
          padding-block-start: ${euiTheme.size.s};
          border-block-start: ${euiTheme.border.thin};
        }
      `}
    >
      {children}
    </ul>
  );
};

const Row = ({
  icon,
  testSubj,
  children,
}: {
  icon: React.ReactElement;
  testSubj: string;
  children: React.ReactNode;
}): React.ReactElement => (
  <li data-test-subj={testSubj}>
    <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={false}>{icon}</EuiFlexItem>
      <EuiFlexItem>{children}</EuiFlexItem>
    </EuiFlexGroup>
  </li>
);

const CHECK_OUTCOME_ICONS: Record<
  HypothesisCheckOutcome,
  { type: string; color: 'success' | 'danger' | 'warning' | 'subdued' }
> = {
  supports: { type: 'check', color: 'success' },
  contradicts: { type: 'cross', color: 'danger' },
  inconclusive: { type: 'dotInCircle', color: 'warning' },
  not_tested: { type: 'minus', color: 'subdued' },
};

const CheckRow = ({ check: { expected, found, outcome } }: { check: HypothesisCheck }) => {
  const { type, color } = CHECK_OUTCOME_ICONS[outcome];
  return (
    <Row
      testSubj={`investigationHypothesisCheck-${outcome}`}
      icon={
        <EuiIcon type={type} color={color} aria-label={HYPOTHESIS_CHECK_OUTCOME_LABELS[outcome]} />
      }
    >
      <EuiText size="s">
        <p>{expected}</p>
      </EuiText>
      {found.trim() && (
        <TimeAwareMarkdown textSize="xs" color="subdued">
          {found}
        </TimeAwareMarkdown>
      )}
    </Row>
  );
};

/**
 * A hypothesis's detail, as labelled sections: why it has its status, what the data shows (its
 * charts, each with a one-line caveat), how it was tested (one row per check: what was expected,
 * then what was found) and its blind spots. Every section but Why shows only when it has something.
 */
export const HypothesisDetail = ({
  reason,
  evidence = [],
  checks = [],
  unknowns = [],
}: HypothesisDetailProps): React.ReactElement => {
  const blindSpots = unknowns.filter((item) => item.trim());
  return (
    <>
      <DetailSection title={HYPOTHESIS_SECTION_LABELS.why} testSubj="investigationHypothesisReason">
        {reason?.trim() ? (
          <TimeAwareMarkdown textSize="s">{reason}</TimeAwareMarkdown>
        ) : (
          <EuiText size="s" color="subdued">
            <p>{NO_REASON}</p>
          </EuiText>
        )}
      </DetailSection>
      {evidence.length > 0 && (
        <DetailSection
          title={HYPOTHESIS_SECTION_LABELS.data}
          testSubj="investigationHypothesisData"
        >
          {evidence.map((item, index) => (
            <React.Fragment key={index}>
              {index > 0 && <EuiSpacer size="m" />}
              <EvidenceView evidence={item} isDescriptionCaption />
            </React.Fragment>
          ))}
        </DetailSection>
      )}
      {checks.length > 0 && (
        <DetailSection
          title={HYPOTHESIS_SECTION_LABELS.checks}
          testSubj="investigationHypothesisChecks"
        >
          <Rows testSubj="investigationHypothesisCheckList">
            {checks.map((check, index) => (
              <CheckRow key={index} check={check} />
            ))}
          </Rows>
        </DetailSection>
      )}
      {blindSpots.length > 0 && (
        <DetailSection
          title={HYPOTHESIS_SECTION_LABELS.blindSpots}
          testSubj="investigationHypothesisBlindSpots"
        >
          <Rows testSubj="investigationHypothesisBlindSpotList">
            {blindSpots.map((item, index) => (
              <Row
                key={index}
                testSubj="investigationHypothesisBlindSpot"
                icon={<EuiIcon type="question" color="warning" aria-label={BLIND_SPOT_LABEL} />}
              >
                <TimeAwareMarkdown textSize="s">{item}</TimeAwareMarkdown>
              </Row>
            ))}
          </Rows>
        </DetailSection>
      )}
    </>
  );
};

const HypothesisItem = ({
  hypothesis: { candidate, confidence, status, reason, checks, unknowns, evidence = [] },
  variant,
}: {
  hypothesis: Hypothesis;
  variant: InvestigationAttachmentVariant;
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'investigationHypothesis' });
  return (
    <EuiAccordion
      id={accordionId}
      data-test-subj="investigationHypothesis"
      paddingSize="s"
      buttonProps={{ 'data-test-subj': 'investigationHypothesisToggle' }}
      buttonContent={
        <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <HypothesisStatusIcon status={status} />
          </EuiFlexItem>
          <EuiFlexItem grow={true}>
            <EuiText size="xs" color="text">
              <strong>{HYPOTHESIS_LABEL}</strong> <span>{candidate}</span>
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
      extraAction={
        <EuiBadge
          color={status === 'confirmed' ? 'success' : 'hollow'}
          data-test-subj="investigationHypothesisConfidence"
        >
          {likelyCauseLabel(confidence)}
        </EuiBadge>
      }
    >
      <HypothesisDetail
        reason={reason}
        checks={checks}
        unknowns={unknowns}
        evidence={variant === 'details' ? evidence : []}
      />
    </EuiAccordion>
  );
};

/**
 * The hypotheses an investigation considered, in the order the agent reported them: one collapsed
 * row each with its status and how likely it is the cause, expanding to its labelled sections. The
 * details flyout also shows each hypothesis's charts; the inline chat render leaves them out.
 */
export const HypothesesList: React.FC<{
  hypotheses: Hypothesis[];
  variant: InvestigationAttachmentVariant;
}> = ({ hypotheses, variant }) => {
  if (hypotheses.length === 0) {
    return (
      <EuiText size="s" color="subdued" data-test-subj="investigationHypothesesEmpty">
        {NO_HYPOTHESES}
      </EuiText>
    );
  }
  return (
    <EuiFlexGroup direction="column" gutterSize="m" data-test-subj="investigationHypotheses">
      {hypotheses.map((hypothesis, index) => (
        <EuiFlexItem grow={false} key={index}>
          <HypothesisItem hypothesis={hypothesis} variant={variant} />
        </EuiFlexItem>
      ))}
    </EuiFlexGroup>
  );
};

export const HypothesesView: React.FC<
  InvestigationAttachmentContentProps<InvestigationHypotheses>
> = ({ document: { hypotheses }, variant }) => (
  <HypothesesList hypotheses={hypotheses} variant={variant} />
);
