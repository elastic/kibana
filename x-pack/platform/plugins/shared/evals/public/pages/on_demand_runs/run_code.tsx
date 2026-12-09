/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiLink, EuiToolTip } from '@elastic/eui';
import type { CiRunSummary } from '../../../common/ci_runs/ci_runs';
import { onDemandRunsStrings } from './translations';

const GITHUB_REPO_URL = 'https://github.com/elastic/kibana';
const SHORT_SHA_LENGTH = 8;

/**
 * The code a run used: its PR, or its branch linked to the exact commit it ran on (the branch
 * itself until Buildkite resolves the commit).
 */
export const RunCode: React.FC<{
  run: Pick<CiRunSummary, 'branch' | 'commit' | 'pull_request'>;
}> = ({ run: { branch, commit, pull_request: pullRequest } }) => {
  if (pullRequest) {
    return (
      <EuiLink href={`${GITHUB_REPO_URL}/pull/${pullRequest}`} target="_blank" external>
        {onDemandRunsStrings.getPullRequest(pullRequest)}
      </EuiLink>
    );
  }
  if (!commit) {
    return (
      <EuiLink href={`${GITHUB_REPO_URL}/tree/${branch}`} target="_blank" external>
        <code>{branch}</code>
      </EuiLink>
    );
  }
  return (
    <EuiToolTip content={onDemandRunsStrings.getCommitTooltip(commit)}>
      <EuiLink href={`${GITHUB_REPO_URL}/commit/${commit}`} target="_blank" external>
        <code>
          {branch} @ {commit.slice(0, SHORT_SHA_LENGTH)}
        </code>
      </EuiLink>
    </EuiToolTip>
  );
};
