/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import MarkdownIt from 'markdown-it';
import type { IBasePath } from '@kbn/core-http-browser';
import { getApprovalOutcomeBadge } from './approval_outcome';
import { getWorkflowPath } from './approval_action_details';
import { resolveAppHref } from './markdown_link';
import {
  formatDateTime,
  getProposalCaption,
  getProposalDecision,
  isProposalReplaced,
} from './proposal_helpers';
import { APPROVAL_MODAL_TRANSLATIONS, COPY_PROPOSAL_TRANSLATIONS } from './translations';
import type { ApprovalProposal } from './types';

export interface FormatProposalForCopyOptions {
  /** Resolves in-app links with the server base path and the current space. */
  basePath?: IBasePath;
  /** Prefixed to in-app links so they still work once pasted elsewhere. Defaults to the page's. */
  origin?: string;
}

// A markdown link or image target that starts with a single `/`: an in-app path.
const ROOT_RELATIVE_LINK = /\]\((\/(?!\/)[^)\s]*)\)/g;

const toAbsoluteUrl = (path: string, { basePath, origin }: FormatProposalForCopyOptions): string =>
  `${origin ?? ''}${resolveAppHref(path, basePath)}`;

const getStatusLabel = (proposal: ApprovalProposal): string | undefined => {
  const decision = getProposalDecision(proposal);
  if (decision) {
    return getApprovalOutcomeBadge(decision.status)?.label;
  }
  // A replaced revision has no state of its own: its successor carries it.
  return isProposalReplaced(proposal) ? undefined : APPROVAL_MODAL_TRANSLATIONS.needsReviewBadge;
};

const getDecisionLine = (proposal: ApprovalProposal): string | undefined => {
  const decision = getProposalDecision(proposal);
  if (!decision) {
    return undefined;
  }
  // An aborted gate explains itself in `executionError`, as its callout shows.
  const rawReason =
    decision.status === 'aborted' ? (proposal.executionError ?? decision.reason) : decision.reason;
  const reason =
    typeof rawReason === 'string' && rawReason.trim() !== '' ? rawReason.trim() : undefined;
  // Expired and aborted proposals have no actor: only their reason, if any, is worth copying.
  const who =
    decision.actorName &&
    APPROVAL_MODAL_TRANSLATIONS.whoAndWhenBannerDescription(
      decision.actorName,
      decision.decidedAt ? formatDateTime(decision.decidedAt) : undefined
    );
  return [who, reason].filter(Boolean).join(' — ') || undefined;
};

// Raw HTML in a comment is escaped, not passed through, and single newlines are kept as breaks.
// Bare `http(s)://` URLs, such as the workflow and execution ones, become links; `example.com`
// alone does not.
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

/**
 * Apps that paste HTML (Slack, for one) drop the CSS margins between paragraphs, so the blank line
 * between two blocks is written out as an empty paragraph.
 */
const BLANK_LINE = '<p><br></p>';
const BLOCK_BOUNDARY =
  /(<\/(?:p|pre|ul|ol|blockquote|h[1-6]|table)>)\n(?=<(?:p|pre|ul|ol|blockquote|h[1-6]|table|hr)\b)/g;

const toPasteFriendlyHtml = (html: string): string =>
  html
    // The newline markdown-it writes after a break reads as a leading space on the next line.
    .replace(/<br>\n/g, '<br>')
    .replace(BLOCK_BOUNDARY, `$1${BLANK_LINE}`);

/** Everything after the title, as markdown sections. */
const getBodySections = (
  proposal: ApprovalProposal,
  options: FormatProposalForCopyOptions
): string[] => {
  const sections: string[] = [];

  const status = getStatusLabel(proposal);
  const caption = getProposalCaption(proposal, { includeRiskDetails: true });
  const summary = [
    status && `${COPY_PROPOSAL_TRANSLATIONS.status}: ${status}`,
    caption && `${COPY_PROPOSAL_TRANSLATIONS.details}: ${caption}`,
  ].filter(Boolean);
  if (summary.length > 0) {
    sections.push(summary.join('\n'));
  }

  const comment = proposal.comment?.trim();
  if (comment) {
    const withAbsoluteLinks = comment.replace(
      ROOT_RELATIVE_LINK,
      (_match, path: string) => `](${toAbsoluteUrl(path, options)})`
    );
    sections.push(`${COPY_PROPOSAL_TRANSLATIONS.description}:\n${withAbsoluteLinks}`);
  }

  const { actionWorkflowId, actionExecutionId, actionInput, action } = proposal;
  if (actionWorkflowId) {
    const workflowName = action?.name ?? actionWorkflowId;
    const workflowLines = [
      `${COPY_PROPOSAL_TRANSLATIONS.workflow}: ${workflowName} (${toAbsoluteUrl(
        getWorkflowPath(actionWorkflowId),
        options
      )})`,
    ];
    if (actionExecutionId) {
      workflowLines.push(
        `${COPY_PROPOSAL_TRANSLATIONS.execution}: ${toAbsoluteUrl(
          getWorkflowPath(actionWorkflowId, actionExecutionId),
          options
        )}`
      );
    }
    sections.push(workflowLines.join('\n'));
    if (actionInput !== undefined) {
      sections.push(
        `${APPROVAL_MODAL_TRANSLATIONS.actionInputToggle}:\n\`\`\`json\n${JSON.stringify(
          actionInput,
          null,
          2
        )}\n\`\`\``
      );
    }
  }

  const decisionLine = getDecisionLine(proposal);
  if (decisionLine) {
    sections.push(`${COPY_PROPOSAL_TRANSLATIONS.decision}: ${decisionLine}`);
  }

  return sections;
};

/**
 * Formats a proposal as markdown text, for a terminal or an agent harness: the title, then
 * labelled sections separated by blank lines, and the action input in a fenced JSON block. In-app
 * links are made absolute so they still resolve outside Kibana.
 */
export const formatProposalForCopy = (
  proposal: ApprovalProposal,
  options: FormatProposalForCopyOptions = {}
): string => [proposal.title, ...getBodySections(proposal, options)].join('\n\n');

/**
 * The same content as {@link formatProposalForCopy}, rendered to HTML with a bold title. Slack,
 * documents and email keep its formatting on paste, which they do not do for markdown text.
 */
export const formatProposalForCopyAsHtml = (
  proposal: ApprovalProposal,
  options: FormatProposalForCopyOptions = {}
): string =>
  toPasteFriendlyHtml(
    `<p><strong>${markdown.utils.escapeHtml(proposal.title)}</strong></p>\n${markdown.render(
      getBodySections(proposal, options).join('\n\n')
    )}`
  );
