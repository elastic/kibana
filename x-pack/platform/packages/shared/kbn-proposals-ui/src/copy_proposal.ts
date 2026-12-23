/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import copy from 'copy-to-clipboard';
import {
  formatProposalForCopy,
  formatProposalForCopyAsHtml,
  type FormatProposalForCopyOptions,
} from './format_proposal_for_copy';
import type { ApprovalProposal } from './types';

/** Copies the proposal to the clipboard as HTML and as markdown text, and returns whether it worked. */
export const copyProposal = (
  proposal: ApprovalProposal,
  options: FormatProposalForCopyOptions
): boolean => {
  const text = formatProposalForCopy(proposal, options);
  return copy(formatProposalForCopyAsHtml(proposal, options), {
    format: 'text/html',
    onCopy: (clipboardData) => (clipboardData as DataTransfer).setData('text/plain', text),
  });
};
