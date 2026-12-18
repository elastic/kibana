/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import type { FlyoutFooterMenuPanel } from '@kbn/flyout-template';
import { useKibana } from '../../../common/lib/kibana';
import { SecurityAgentBuilderAttachments } from '../../../../common/constants';
import { REPORT, VERDICT_REASONS, AI_SUMMARY_HIGHLIGHTS } from '../report_data';
import * as i18n from '../translations';

const getAgentPrompt = (verdict: string, ruleName: string) =>
  verdict === 'Benign'
    ? `Help me open a GH ticket to inform the Detections team so they can fine tune this rule: ${ruleName}`
    : `Help me notify the Trade team so they can turn on this rule: ${ruleName} to prevent malicious behavior`;

const getReportText = () =>
  [
    `Detonation report for ${REPORT.fileName}`,
    `SHA-256: ${REPORT.sha256}`,
    `Verdict: ${REPORT.verdict} (threat score ${REPORT.score}/100)`,
    `Rule: ${REPORT.ruleName}`,
    '',
    ...AI_SUMMARY_HIGHLIGHTS.map(({ title, text }) => `${title}: ${text}`),
    '',
    'Why this verdict:',
    ...VERDICT_REASONS.map((r) => `- [${r.severity}] ${r.title} (+${r.points})`),
  ].join('\n');

export const DETONATION_FOOTER_TEST_ID = 'detonationReportFooter';
export const DETONATION_TAKE_ACTION_TEST_ID = 'detonationReportTakeAction';

/**
 * Items of the "Take action" menu in the footer of the detonation report flyout (response actions
 * for the detonated file). Prototype: the actions only close the menu, except opening the GH issue,
 * which starts an AI Agent conversation with the report attached.
 */
export const useTakeActionPanels = (): FlyoutFooterMenuPanel[] => {
  const { agentBuilder, http } = useKibana().services;
  const ruleUrl = `${window.location.origin}${http.basePath.prepend(
    `/app/security/rules/id/${REPORT.ruleId}`
  )}`;

  // Opens a new AI Agent conversation with the detonation report attached and a prompt that
  // depends on the verdict.
  const openAgentChat = useCallback(() => {
    agentBuilder?.openChat?.({
      autoSendInitialMessage: false,
      newConversation: true,
      initialMessage: getAgentPrompt(REPORT.verdict, `[${REPORT.ruleName}](${ruleUrl})`),
      attachments: [
        {
          id: `${SecurityAgentBuilderAttachments.detonation}-${REPORT.reportId}`,
          type: SecurityAgentBuilderAttachments.detonation,
          data: {
            attachmentLabel: `${REPORT.fileName} · ${i18n.DETONATION_REPORT_TITLE}`,
            report: getReportText(),
          },
        },
      ],
      sessionTag: 'security',
    });
  }, [agentBuilder, ruleUrl]);

  return useMemo<FlyoutFooterMenuPanel[]>(
    () => [
      {
        id: 0,
        items: [
          {
            name: i18n.ISOLATE_HOST,
            icon: 'lock',
            'data-test-subj': 'detonationActionIsolateHost',
          },
          {
            name: i18n.ADD_TO_NEW_CASE,
            icon: 'briefcase',
            'data-test-subj': 'detonationActionAddToCase',
          },
          {
            name: i18n.OPEN_GH_ISSUE,
            icon: 'productAgent',
            onClick: openAgentChat,
            'data-test-subj': 'detonationActionOpenGhIssue',
          },
        ],
      },
    ],
    [openAgentChat]
  );
};
