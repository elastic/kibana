/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiCallOut,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { ExpandableSection } from '../../shared/components/expandable_section';
import { HighlightedFields } from './highlighted_fields';
import { ActivityGraph } from './activity_graph';
import { StatusSteps } from './status_steps';
import { useKibana } from '../../../common/lib/kibana';
import type { Severity } from '../report_data';
import { AI_SUMMARY_HIGHLIGHTS, FILE_CONTEXT_ROWS, REPORT, VERDICT_REASONS } from '../report_data';
import * as i18n from '../translations';
import { toTitleCase } from '../title_case';
import { SandboxAlertsSection } from '../sandbox_alerts/mini_section';
import { APP_UI_ID, SecurityPageName } from '../../../../common/constants';
import { getEditRuleUrl } from '../../../common/components/link_to/redirect_to_detection_engine';

export const DETONATION_CONTENT_TEST_ID = 'detonationReportContent';

const SEVERITY_COLOR: Record<Severity, string> = { High: 'danger', Med: 'warning' };
interface SectionProps {
  title: string;
  /** Optional element shown after the title, e.g. a count. */
  badge?: React.ReactNode;
  expanded: boolean;
  children: React.ReactNode;
  ['data-test-subj']: string;
}

/**
 * Collapsible report section, styled like the plain accordion sections of the alert flyout
 * (chevron and bold title, no panel), with a rule underneath.
 */
const Section = ({
  title,
  badge,
  expanded,
  children,
  'data-test-subj': dataTestSubj,
}: SectionProps) => (
  <>
    <ExpandableSection
      data-test-subj={dataTestSubj}
      expanded={expanded}
      gutterSize="s"
      title={
        <>
          {title}
          {badge ? <> {badge}</> : null}
        </>
      }
    >
      {children}
    </ExpandableSection>
    <EuiHorizontalRule margin="m" />
  </>
);

const Eyebrow = ({ children }: { children: string }) => (
  <EuiTitle size="xxxs">
    <h4>{toTitleCase(children)}</h4>
  </EuiTitle>
);

const ScoreRing = memo(({ score }: { score: number }) => {
  const { euiTheme } = useEuiTheme();
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg width={96} height={96} viewBox="0 0 96 96" role="img" aria-label={`${score} / 100`}>
      <circle
        cx={48}
        cy={48}
        r={radius}
        fill="none"
        stroke={euiTheme.colors.borderBaseDanger}
        strokeWidth={8}
      />
      <circle
        cx={48}
        cy={48}
        r={radius}
        fill="none"
        stroke={euiTheme.colors.textDanger}
        strokeWidth={8}
        strokeLinecap="round"
        strokeDasharray={`${(score / 100) * circumference} ${circumference}`}
        transform="rotate(-90 48 48)"
      />
      <text
        x={48}
        y={58}
        textAnchor="middle"
        fontSize={30}
        fontWeight={euiTheme.font.weight.bold}
        fill={euiTheme.colors.textDanger}
      >
        {score}
      </text>
    </svg>
  );
});
ScoreRing.displayName = 'ScoreRing';

const VerdictPanel = memo(({ noAiSummary }: { noAiSummary: boolean }) => {
  const { euiTheme } = useEuiTheme();
  const [isGenerated, setIsGenerated] = useState(!noAiSummary);
  return (
    <EuiPanel
      color="plain"
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj="detonationVerdictPanel"
    >
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <ScoreRing score={REPORT.score} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h3 css={{ color: euiTheme.colors.textDanger }}>{i18n.MALICIOUS}</h3>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            {i18n.THREAT_SCORE_LABEL}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {!isGenerated ? (
        <EuiPanel
          hasBorder
          hasShadow={false}
          paddingSize="m"
          data-test-subj="detonationGenerateAiSummary"
        >
          <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
            <EuiFlexItem>
              <EuiText size="s">{i18n.GENERATE_AI_SUMMARY_TEXT}</EuiText>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton
                color="primary"
                size="s"
                iconType="sparkles"
                css={{
                  color: '#4A3FB8',
                  background: 'linear-gradient(90deg, #E4EAFD 0%, #EADFFB 100%)',
                  '&:hover, &:focus': {
                    background: 'linear-gradient(90deg, #D8E1FC 0%, #E2D2FA 100%)',
                  },
                  '.euiButton__text, .euiIcon, svg': { color: '#4A3FB8', fill: '#4A3FB8' },
                }}
                onClick={() => setIsGenerated(true)}
                data-test-subj="detonationGenerateAiSummaryButton"
              >
                {i18n.GENERATE}
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        </EuiPanel>
      ) : (
        <>
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <Eyebrow>{i18n.AI_SUMMARY}</Eyebrow>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIcon type="sparkles" size="m" aria-hidden={true} />
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <div data-test-subj="detonationAiSummary">
            {AI_SUMMARY_HIGHLIGHTS.map(({ title, text }, index) => (
              <React.Fragment key={title}>
                <EuiText size="s">
                  <strong>{title}</strong>
                </EuiText>
                <EuiText size="xs" color="subdued">
                  {text}
                </EuiText>
                {index < AI_SUMMARY_HIGHLIGHTS.length - 1 && <EuiSpacer size="s" />}
              </React.Fragment>
            ))}
          </div>
        </>
      )}
      <EuiSpacer size="m" />
      <Eyebrow>{i18n.WHY_THIS_VERDICT}</Eyebrow>
      {VERDICT_REASONS.map((reason) => (
        <React.Fragment key={reason.title}>
          <EuiHorizontalRule margin="s" />
          <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
            <EuiFlexItem grow={false} css={{ width: 48 }}>
              <span>
                <EuiBadge color={SEVERITY_COLOR[reason.severity]}>{reason.severity}</EuiBadge>
              </span>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="s">{reason.title}</EuiText>
              {reason.detail && (
                <EuiText size="xs" color="subdued">
                  {reason.detail}
                </EuiText>
              )}
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="s" color="danger">
                <strong>{`+${reason.points}`}</strong>
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </React.Fragment>
      ))}
      <EuiSpacer size="m" />
      <SandboxAlertsSection />
    </EuiPanel>
  );
});
VerdictPanel.displayName = 'VerdictPanel';

const buildCaseDescription = () =>
  [
    `**File:** ${REPORT.fileName}`,
    `**SHA-256:** \`${REPORT.sha256}\``,
    `**Verdict:** ${REPORT.verdict} (score ${REPORT.score}/100)`,
    `**Detonation report:** ${REPORT.reportId}`,
    `**Rule:** ${REPORT.ruleName}`,
    `**Submitted:** ${REPORT.submitted}`,
    `**Source:** ${REPORT.sourceText}`,
    '',
    '**Why it was flagged**',
    ...VERDICT_REASONS.map(
      (reason) =>
        `- [${reason.severity}] ${reason.title}${reason.detail ? ` (${reason.detail})` : ''} +${
          reason.points
        }`
    ),
  ].join('\n');

const RecommendedActions = memo(() => {
  const isMalicious = REPORT.verdict === 'Malicious';
  const { cases, application } = useKibana().services;
  const { useCasesAddToNewCaseFlyout } = cases.hooks;
  const description = useMemo(buildCaseDescription, []);
  const newCaseFlyout = useCasesAddToNewCaseFlyout({
    initialValue: {
      title: `${REPORT.verdict} file detonated: ${REPORT.fileName}`,
      description,
      tags: ['detonation', REPORT.verdict.toLowerCase()],
    },
  });
  const onOpenCase = () => {
    // The create-case form reads its description from session storage (same workaround as siem readiness)
    sessionStorage.setItem(
      'cases.securitySolution.createCase.description.markdownEditor',
      description
    );
    newCaseFlyout.open();
  };
  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      data-test-subj="detonationRecommendedActions"
    >
      <Eyebrow>{i18n.RECOMMENDED_ACTIONS}</Eyebrow>
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{isMalicious ? i18n.TURN_ON_RULE : i18n.ADJUST_RULE}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued">
            {isMalicious
              ? i18n.TURN_ON_RULE_DESCRIPTION(REPORT.ruleName)
              : i18n.ADJUST_RULE_DESCRIPTION(REPORT.ruleName)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType={isMalicious ? 'briefcase' : 'logoGithub'}
            onClick={isMalicious ? onOpenCase : undefined}
            data-test-subj={isMalicious ? 'detonationOpenCase' : 'detonationOpenGhTicket'}
          >
            {isMalicious ? i18n.OPEN_CASE : i18n.OPEN_GH_TICKET}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiHorizontalRule margin="m" />
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem>
          <EuiText size="s">
            <strong>{i18n.EDIT_RULE}</strong>
          </EuiText>
          <EuiText size="xs" color="subdued">
            {i18n.EDIT_RULE_DESCRIPTION(REPORT.ruleName)}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            iconType="pencil"
            onClick={() =>
              application.navigateToApp(APP_UI_ID, {
                deepLinkId: SecurityPageName.rules,
                path: getEditRuleUrl(REPORT.ruleId),
              })
            }
            data-test-subj="detonationEditRule"
          >
            {i18n.EDIT_RULE}
          </EuiButton>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
});
RecommendedActions.displayName = 'RecommendedActions';

const FileContext = memo(() => {
  return (
    <Section title={i18n.FILE_CONTEXT} expanded={true} data-test-subj="detonationFileContext">
      <EuiPanel hasBorder hasShadow={false} data-test-subj="detonationFileContextPanel">
        <EuiCallOut
          size="s"
          color="warning"
          iconType="warning"
          title={`${i18n.FILE_CONTEXT_CALLOUT_TITLE} — ${i18n.FILE_CONTEXT_CALLOUT_TEXT}`}
        />
        <EuiSpacer size="m" />
        <EuiDescriptionList
          type="column"
          compressed
          columnWidths={[1, 2]}
          listItems={FILE_CONTEXT_ROWS.map(([title, description]) => ({ title, description }))}
        />
      </EuiPanel>
    </Section>
  );
});
FileContext.displayName = 'FileContext';

/**
 * Visualizations of the overview tab: the process and network activity of the detonation, as a
 * graph like the alert flyout's graph preview.
 */
const Visualizations = memo(() => (
  <Section title={i18n.VISUALIZATIONS} expanded={true} data-test-subj="detonationVisualizations">
    <ActivityGraph />
  </Section>
));
Visualizations.displayName = 'Visualizations';

/**
 * Overview tab of the detonation report flyout: the verdict, recommended actions, highlighted
 * fields, visualizations and file context. The tabs themselves belong to the flyout (see
 * `ReportView`).
 */
export const Content = memo(({ noAiSummary = false }: { noAiSummary?: boolean }) => (
  <EuiFlexGroup
    direction="column"
    gutterSize="m"
    responsive={false}
    data-test-subj={DETONATION_CONTENT_TEST_ID}
  >
    <EuiFlexItem>
      <Section
        title={i18n.DETONATION_STATUS}
        expanded={true}
        data-test-subj="detonationStatusSection"
      >
        <EuiPanel hasBorder hasShadow={false} data-test-subj="detonationStatusPanel">
          <StatusSteps />
        </EuiPanel>
      </Section>
    </EuiFlexItem>
    <EuiFlexItem>
      <VerdictPanel noAiSummary={noAiSummary} />
    </EuiFlexItem>
    <EuiFlexItem>
      <RecommendedActions />
    </EuiFlexItem>
    <EuiFlexItem>
      <HighlightedFields />
    </EuiFlexItem>
    <EuiFlexItem>
      <Visualizations />
    </EuiFlexItem>
    <EuiFlexItem>
      <FileContext />
    </EuiFlexItem>
  </EuiFlexGroup>
));

Content.displayName = 'Content';
