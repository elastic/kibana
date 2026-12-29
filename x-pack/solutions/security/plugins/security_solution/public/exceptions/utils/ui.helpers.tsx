/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { EuiCommentProps } from '@elastic/eui';
import { EuiText, EuiAvatar, EuiLink } from '@elastic/eui';

import type { CommentsArray } from '@kbn/securitysolution-io-ts-list-types';

import { css } from '@emotion/react';

import moment from 'moment';
import { useKibana } from '../../common/lib/kibana';
import * as i18n from './translations';
import { WithCopyToClipboard } from '../../common/lib/clipboard/with_copy_to_clipboard';

const commentCss = css`
  white-space: pre-wrap;
`;

const alertZeroLink =
  /^(Investigation|Proposal): (\/s\/[a-z0-9_-]+\/app\/alertzero\?selectedConversationId=[\w-]+(?:&selectedProposalId=[\w-]+)?)$/gm;

const ExceptionComment = ({ comment }: { comment: string }) => {
  const { http } = useKibana().services;
  const links = [...comment.matchAll(alertZeroLink)];
  let offset = 0;
  const content = links.flatMap((match) => {
    const [line, label, path] = match;
    const start = match.index;
    const lead = comment.slice(offset, start);
    offset = start + line.length;
    return [
      lead,
      <EuiLink key={start} href={`${http?.basePath.serverBasePath ?? ''}${path}`}>
        {label}
      </EuiLink>,
    ];
  });
  return (
    <EuiText size="s" css={commentCss}>
      {content}
      {comment.slice(offset)}
    </EuiText>
  );
};

/**
 * Formats ExceptionItem.comments into EuiCommentList format
 *
 * @param comments ExceptionItem.comments
 */
export const getFormattedComments = (comments: CommentsArray): EuiCommentProps[] =>
  comments.map((commentItem) => ({
    username: commentItem.created_by,
    timestamp: moment(commentItem.created_at).format('on MMM Do YYYY @ HH:mm:ss'),
    event: i18n.COMMENT_EVENT,
    timelineAvatar: <EuiAvatar size="l" name={commentItem.created_by.toUpperCase()} />,
    children: <ExceptionComment comment={commentItem.comment} />,
    actions: (
      <WithCopyToClipboard
        data-test-subj="copy-to-clipboard"
        text={commentItem.comment}
        titleSummary={i18n.ADD_TO_CLIPBOARD}
      />
    ),
  }));
