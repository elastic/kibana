/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiBasicTable,
  EuiButton,
  EuiCallOut,
  EuiCode,
  EuiDescriptionList,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import type { EuiBasicTableColumn } from '@elastic/eui';
import { ExpandableSection } from '../../shared/components/expandable_section';
import { HighlightedFields } from './highlighted_fields';
import { useKibana } from '../../../common/lib/kibana';
import type { ActivityAction, ActivityKind, NetworkFlag, Severity } from '../report_data';
import {
  ACTIVITY_COUNTS,
  ACTIVITY_ROWS,
  AI_SUMMARY_HIGHLIGHTS,
  FILE_CONTEXT_ROWS,
  NETWORK_ROWS,
  RELATED_FILES,
  REPORT,
  SURICATA_MATCHES,
  VERDICT_REASONS,
  YARA_MATCHES,
} from '../report_data';
import * as i18n from '../translations';
import { toTitleCase } from '../title_case';
import { useFlowVariant } from '../flow_variant';
import { SandboxAlertsSection } from '../sandbox_alerts/mini_section';
import { ActivityTimeline } from './activity_timeline';
import { APP_UI_ID, SecurityPageName } from '../../../../common/constants';
import { getEditRuleUrl } from '../../../common/components/link_to/redirect_to_detection_engine';

export const DETONATION_CONTENT_TEST_ID = 'detonationReportContent';

const SEVERITY_COLOR: Record<Severity, string> = { High: 'danger', Med: 'warning' };
const FLAG_COLOR: Record<NetworkFlag, string> = {
  C2: 'danger',
  Recon: 'warning',
  Benign: 'default',
};
const ACTION_COLOR: Record<ActivityAction, string> = {
  Dropped: 'danger',
  Written: 'warning',
  Modified: 'warning',
  Created: 'default',
  Deleted: 'default',
  Started: 'default',
};

const CountBadge = ({ count }: { count: number }) => <EuiBadge color="hollow">{count}</EuiBadge>;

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
  const flowVariant = useFlowVariant();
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
        <EuiPanel hasBorder hasShadow={false} paddingSize="m" data-test-subj="detonationGenerateAiSummary">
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
      {flowVariant === 'modal' && (
        <>
          <EuiSpacer size="m" />
          <SandboxAlertsSection />
        </>
      )}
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
    sessionStorage.setItem('cases.securitySolution.createCase.description.markdownEditor', description);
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

const NetworkActivity = memo(() => {
  const columns: Array<EuiBasicTableColumn<(typeof NETWORK_ROWS)[number]>> = [
    {
      field: 'host',
      name: i18n.DOMAIN_OR_IP,
      render: (host: string, row) => (
        <div>
          <EuiText
            size="s"
            color={row.isMalicious ? 'danger' : 'default'}
            css={{ wordBreak: 'break-all' }}
          >
            {row.isMalicious ? <strong>{host}</strong> : host}
          </EuiText>
          <EuiText size="xs" color="subdued" css={{ wordBreak: 'break-all' }}>
            {row.detail}
          </EuiText>
        </div>
      ),
    },
    { field: 'port', name: i18n.PORT, width: '70px' },
    {
      field: 'flag',
      name: i18n.FLAG,
      width: '90px',
      render: (flag: NetworkFlag) => <EuiBadge color={FLAG_COLOR[flag]}>{flag}</EuiBadge>,
    },
  ];
  return (
    <Section
      title={i18n.NETWORK_ACTIVITY}
      badge={<CountBadge count={NETWORK_ROWS.length} />}
      expanded={true}
      data-test-subj="detonationNetworkActivity"
    >
      <EuiBasicTable
        tableCaption={i18n.NETWORK_ACTIVITY}
        items={NETWORK_ROWS}
        columns={columns}
        itemId="id"
      />
    </Section>
  );
});
NetworkActivity.displayName = 'NetworkActivity';

const FileAndSystemActivity = memo(() => {
  const [selectedTab, setSelectedTab] = useState<ActivityKind | 'all'>('files');
  const tabs: Array<{ id: ActivityKind | 'all'; label: string; count: number }> = [
    { id: 'files', label: i18n.TAB_FILES, count: ACTIVITY_COUNTS.files },
    { id: 'processes', label: i18n.TAB_PROCESSES, count: ACTIVITY_COUNTS.processes },
    { id: 'registry', label: i18n.TAB_REGISTRY, count: ACTIVITY_COUNTS.registry },
    { id: 'all', label: i18n.TAB_ALL, count: ACTIVITY_COUNTS.all },
  ];
  const items = useMemo(
    () =>
      selectedTab === 'all'
        ? ACTIVITY_ROWS
        : ACTIVITY_ROWS.filter((row) => row.kind === selectedTab),
    [selectedTab]
  );
  const columns: Array<EuiBasicTableColumn<(typeof ACTIVITY_ROWS)[number]>> = [
    {
      field: 'action',
      name: i18n.ACTION,
      width: '100px',
      render: (action: ActivityAction) => (
        <EuiBadge color={ACTION_COLOR[action]}>{action}</EuiBadge>
      ),
    },
    {
      field: 'path',
      name: i18n.PATH,
      render: (path: string) => <EuiCode transparentBackground>{path}</EuiCode>,
    },
  ];
  return (
    <Section
      title={i18n.FILE_AND_SYSTEM_ACTIVITY}
      badge={<CountBadge count={ACTIVITY_COUNTS.all} />}
      expanded={true}
      data-test-subj="detonationFileAndSystemActivity"
    >
      <EuiTabs size="s" bottomBorder={false}>
        {tabs.map((tab) => (
          <EuiTab
            key={tab.id}
            isSelected={tab.id === selectedTab}
            onClick={() => setSelectedTab(tab.id)}
          >
            {`${tab.label} (${tab.count})`}
          </EuiTab>
        ))}
      </EuiTabs>
      <EuiSpacer size="s" />
      <EuiBasicTable
        tableCaption={i18n.FILE_AND_SYSTEM_ACTIVITY}
        items={items}
        columns={columns}
        itemId="id"
      />
    </Section>
  );
});
FileAndSystemActivity.displayName = 'FileAndSystemActivity';

const SuricataAndYara = memo(() => (
  <Section
    title={i18n.SURICATA_AND_YARA}
    badge={<CountBadge count={SURICATA_MATCHES.length + YARA_MATCHES.length} />}
    expanded={true}
    data-test-subj="detonationSuricataAndYara"
  >
    <Eyebrow>{`${i18n.SURICATA} (${SURICATA_MATCHES.length})`}</Eyebrow>
    <EuiSpacer size="s" />
    {SURICATA_MATCHES.map((match) => (
      <div key={match.id}>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiBadge color={SEVERITY_COLOR[match.severity]}>{match.severity}</EuiBadge>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiCode transparentBackground>{match.sid}</EuiCode>
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiText size="s">{match.name}</EuiText>
        <EuiText size="xs" color="subdued">{`→ ${match.target}`}</EuiText>
      </div>
    ))}
    <EuiHorizontalRule margin="s" />
    <Eyebrow>{`${i18n.YARA} (${YARA_MATCHES.length})`}</Eyebrow>
    <EuiSpacer size="s" />
    {YARA_MATCHES.map((match, index) => (
      <div key={match.id}>
        {index > 0 && <EuiSpacer size="s" />}
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiBadge color={SEVERITY_COLOR[match.severity]}>{match.severity}</EuiBadge>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiCode transparentBackground>{match.rule}</EuiCode>
          </EuiFlexItem>
          {match.tag && (
            <EuiFlexItem grow={false}>
              <EuiBadge color="primary">{match.tag}</EuiBadge>
            </EuiFlexItem>
          )}
        </EuiFlexGroup>
        <EuiText size="xs" color="subdued">
          {match.detail}
        </EuiText>
      </div>
    ))}
  </Section>
));
SuricataAndYara.displayName = 'SuricataAndYara';

const FileContext = memo(() => {
  return (
    <Section title={i18n.FILE_CONTEXT} expanded={true} data-test-subj="detonationFileContext">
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
    </Section>
  );
});
FileContext.displayName = 'FileContext';

const Enrichment = memo(() => (
  <Section
    title={i18n.ENRICHMENT}
    badge={<EuiBadge color="hollow">{i18n.OPTIONAL}</EuiBadge>}
    expanded={false}
    data-test-subj="detonationEnrichment"
  >
    <EuiText size="s" color="subdued">
      {'—'}
    </EuiText>
  </Section>
));
Enrichment.displayName = 'Enrichment';

const VisualizationNode = ({
  title,
  subtitle,
  badge,
  badgeColor,
  style,
  testId,
}: {
  title: string;
  subtitle: string;
  badge: string;
  badgeColor: string;
  style: React.CSSProperties;
  testId: string;
}) => {
  const { euiTheme } = useEuiTheme();
  return (
    <div
      css={{
        position: 'absolute',
        transform: 'translate(-50%, -50%)',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: 168,
        padding: 8,
        background: euiTheme.colors.emptyShade,
        border: `1px solid ${euiTheme.colors.lightShade}`,
        borderRadius: euiTheme.border.radius.medium,
        boxShadow: `0 1px 2px ${euiTheme.colors.lightShade}`,
      }}
      style={style}
      data-test-subj={testId}
    >
      <div
        css={{
          flexShrink: 0,
          width: 28,
          height: 28,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: euiTheme.border.radius.small,
          background: euiTheme.colors.backgroundBasePrimary,
        }}
      >
        <EuiIcon type="document" color="primary" aria-hidden={true} />
      </div>
      <div css={{ minWidth: 0, flex: 1 }}>
        <EuiText
          size="xs"
          css={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={title}
        >
          <strong>{title}</strong>
        </EuiText>
        <EuiText size="xs" color="subdued">
          {subtitle}
        </EuiText>
      </div>
      <EuiBadge color={badgeColor}>{badge}</EuiBadge>
    </div>
  );
};

/**
 * Visualizations of the overview tab. Looks like the Graph preview of the alert flyout (titled
 * header and a dotted canvas), but shows the report's file linked to its related files.
 */
const Visualizations = memo(() => {
  const { euiTheme } = useEuiTheme();
  const count = RELATED_FILES.length;
  const ys = RELATED_FILES.map((_, index) => (100 / (count + 1)) * (index + 1));
  const mainX = 24;
  const relatedX = 76;
  return (
    <Section title={i18n.VISUALIZATIONS} expanded={true} data-test-subj="detonationVisualizations">
      <EuiPanel hasBorder hasShadow={false} paddingSize="none" data-test-subj="detonationRelatedGraph">
        <div
          css={{
            padding: `${euiTheme.size.s} ${euiTheme.size.m}`,
            background: euiTheme.colors.backgroundBasePrimary,
            color: euiTheme.colors.primaryText,
            fontWeight: euiTheme.font.weight.bold,
            fontSize: euiTheme.size.m,
            borderBottom: `1px solid ${euiTheme.colors.lightShade}`,
          }}
        >
          {`${i18n.RELATED_FILES} (${count})`}
        </div>
        <div
          css={{
            position: 'relative',
            height: 300,
            backgroundImage: `radial-gradient(${euiTheme.colors.lightShade} 1px, transparent 1px)`,
            backgroundSize: '16px 16px',
          }}
        >
          <svg
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            css={{ position: 'absolute', inset: 0 }}
            aria-hidden="true"
          >
            {ys.map((y, index) => (
              <line
                key={RELATED_FILES[index].id}
                x1={mainX}
                y1={50}
                x2={relatedX}
                y2={y}
                stroke={euiTheme.colors.mediumShade}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {ys.map((y, index) => (
            <div
              key={RELATED_FILES[index].id}
              css={{
                position: 'absolute',
                transform: 'translate(-50%, -50%)',
                padding: '0 6px',
                background: euiTheme.colors.emptyShade,
                border: `1px solid ${euiTheme.colors.lightShade}`,
                borderRadius: euiTheme.border.radius.medium,
                fontSize: 11,
                color: euiTheme.colors.subduedText,
                whiteSpace: 'nowrap',
              }}
              style={{ left: `${(mainX + relatedX) / 2}%`, top: `${(50 + y) / 2}%` }}
            >
              {RELATED_FILES[index].relation}
            </div>
          ))}
          <VisualizationNode
            title={REPORT.fileName}
            subtitle={i18n.DETONATED_FILE}
            badge={String(REPORT.score)}
            badgeColor="danger"
            style={{ left: `${mainX}%`, top: '50%' }}
            testId="detonationGraphMainNode"
          />
          {RELATED_FILES.map((file, index) => (
            <VisualizationNode
              key={file.id}
              title={file.name}
              subtitle={i18n.FILE}
              badge={file.verdict}
              badgeColor={file.verdict === 'Malicious' ? 'danger' : 'warning'}
              style={{ left: `${relatedX}%`, top: `${ys[index]}%` }}
              testId={`detonationGraphNode-${file.id}`}
            />
          ))}
        </div>
      </EuiPanel>
    </Section>
  );
});
Visualizations.displayName = 'Visualizations';

type DetonationTab = 'overview' | 'details';

const TABS: Array<{ id: DetonationTab; name: string }> = [
  { id: 'overview', name: i18n.TAB_OVERVIEW },
  { id: 'details', name: i18n.TAB_DETAILS },
];

/**
 * Body of the detonation report flyout: an Overview tab (verdict, highlighted fields) and a
 * Details tab (the rest of the report).
 */
export const Content = memo(({ noAiSummary = false }: { noAiSummary?: boolean }) => {
  const [selectedTab, setSelectedTab] = useState<DetonationTab>('overview');
  // In the Activity timeline flow the Details tab becomes a timeline named Activity, and the file
  // context moves to the bottom of the Overview tab.
  const isTimelineFlow = useFlowVariant() === 'chat';
  const tabs = isTimelineFlow
    ? TABS.map((tab) => (tab.id === 'details' ? { ...tab, name: i18n.TAB_ACTIVITY } : tab))
    : TABS;
  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="m"
      responsive={false}
      data-test-subj={DETONATION_CONTENT_TEST_ID}
    >
      <EuiFlexItem grow={false}>
        <EuiTabs size="m" data-test-subj="detonationTabs">
          {tabs.map((tab) => (
            <EuiTab
              key={tab.id}
              isSelected={tab.id === selectedTab}
              onClick={() => setSelectedTab(tab.id)}
              data-test-subj={`detonationTab-${tab.id}`}
            >
              {tab.name}
            </EuiTab>
          ))}
        </EuiTabs>
      </EuiFlexItem>
      {selectedTab === 'overview' ? (
        <>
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
          {isTimelineFlow && (
            <EuiFlexItem>
              <FileContext />
            </EuiFlexItem>
          )}
        </>
      ) : isTimelineFlow ? (
        <EuiFlexItem>
          <ActivityTimeline />
        </EuiFlexItem>
      ) : (
        <>
          <EuiFlexItem>
            <NetworkActivity />
          </EuiFlexItem>
          <EuiFlexItem>
            <FileAndSystemActivity />
          </EuiFlexItem>
          <EuiFlexItem>
            <SuricataAndYara />
          </EuiFlexItem>
          <EuiFlexItem>
            <FileContext />
          </EuiFlexItem>
          <EuiFlexItem>
            <Enrichment />
          </EuiFlexItem>
        </>
      )}
    </EuiFlexGroup>
  );
});

Content.displayName = 'Content';
