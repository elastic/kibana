/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { css } from '@emotion/react';
import { EuiIcon, EuiLink, useEuiFontSize, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  GRAPH_ENTITY_NODE_AI_SUMMARY_ID,
  GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID,
} from '../../test_ids';
import { stripMarkdown } from './strip_markdown';

/** Number of text lines shown before the summary is cut off with an ellipsis. */
const AI_SUMMARY_MAX_LINES = 5;

const AI_SUMMARY_TITLE = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.aiSummary.title',
  { defaultMessage: 'AI summary' }
);

const AI_SUMMARY_VIEW_DETAILS = i18n.translate(
  'securitySolutionPackages.csp.graph.entityNode.aiSummary.viewDetails',
  { defaultMessage: 'View full summary' }
);

export interface EntityAiSummaryProps {
  summary: { text: string };
  /** When set, a "View full summary" link is rendered that calls it. */
  onViewDetails?: () => void;
}

/** Compact, assistance-styled box with the entity's persisted AI summary. */
export const EntityAiSummary: React.FC<EntityAiSummaryProps> = ({ summary, onViewDetails }) => {
  const { euiTheme } = useEuiTheme();
  // The xs line height is 16px, which the card's height reservation (see
  // ENTITY_NODE_WITH_AI_SUMMARY_TOTAL_HEIGHT) is estimated with.
  const { fontSize, lineHeight } = useEuiFontSize('xs');
  // The summary is LLM markdown; a line-clamped card cannot render it, so show it as plain text.
  const text = stripMarkdown(summary.text);

  return (
    <div
      data-test-subj={GRAPH_ENTITY_NODE_AI_SUMMARY_ID}
      css={css`
        margin: ${euiTheme.size.m};
        padding: ${euiTheme.size.s} ${euiTheme.size.m};
        background: ${euiTheme.colors.backgroundBaseAssistance};
        border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseAssistance};
        border-radius: ${euiTheme.border.radius.medium};
      `}
    >
      <div
        css={css`
          display: flex;
          align-items: center;
          gap: ${euiTheme.size.xs};
          color: ${euiTheme.colors.textAssistance};
          font-size: ${fontSize};
          font-weight: ${euiTheme.font.weight.bold};
        `}
      >
        <EuiIcon type="sparkles" size="s" color={euiTheme.colors.textAssistance} aria-hidden />
        {AI_SUMMARY_TITLE}
      </div>
      <div
        title={text}
        css={css`
          display: -webkit-box;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: ${AI_SUMMARY_MAX_LINES};
          overflow: hidden;
          margin-top: ${euiTheme.size.xs};
          font-size: ${fontSize};
          line-height: ${lineHeight};
          color: ${euiTheme.colors.textParagraph};
        `}
      >
        {text}
      </div>
      {onViewDetails && (
        <div
          css={css`
            margin-top: ${euiTheme.size.s};
            font-size: ${fontSize};
          `}
        >
          <EuiLink
            data-test-subj={GRAPH_ENTITY_NODE_AI_SUMMARY_VIEW_DETAILS_ID}
            onClick={onViewDetails}
            color="text"
          >
            {AI_SUMMARY_VIEW_DETAILS}
          </EuiLink>
        </div>
      )}
    </div>
  );
};
