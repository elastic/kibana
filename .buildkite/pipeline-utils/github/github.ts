/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RestEndpointMethodTypes } from '@octokit/rest';
import { Octokit } from '@octokit/rest';

export const KIBANA_COMMENT_SIGIL = 'kbn-message-context';

/** A changed file, as reported by the GitHub PR files API or derived from git. */
export type ChangedFile = Pick<
  RestEndpointMethodTypes['pulls']['listFiles']['response']['data'][number],
  'filename' | 'previous_filename'
>;

const github = new Octokit({
  auth: process.env.GITHUB_TOKEN,
});

let prChangesCache: null | RestEndpointMethodTypes['pulls']['listFiles']['response']['data'] = null;

export const getPrChanges = async (
  owner = process.env.GITHUB_PR_BASE_OWNER,
  repo = process.env.GITHUB_PR_BASE_REPO,
  prNumber: undefined | string | number = process.env.GITHUB_PR_NUMBER
) => {
  if (!owner || !repo || !prNumber) {
    throw Error(
      "Couldn't retrieve Github PR info from environment variables in order to retrieve PR changes"
    );
  }

  const files = await github.paginate(github.pulls.listFiles, {
    owner,
    repo,
    pull_number: typeof prNumber === 'number' ? prNumber : parseInt(prNumber, 10),
    per_page: 100,
  });

  return files;
};

export const getPrChangesCached = async () => {
  prChangesCache = prChangesCache || (await getPrChanges());
  return prChangesCache;
};

export const areChangesSkippable = async (
  skippablePaths: RegExp[],
  requiredPaths: RegExp[] = [],
  changes?: ChangedFile[]
) => {
  const prChanges = changes ?? (await getPrChangesCached());

  if (prChanges.length >= 3000) {
    return false;
  }

  if (requiredPaths?.length) {
    const someFilesMatchRequired = requiredPaths.some((path) =>
      prChanges.some(
        (change) => change.filename.match(path) || change.previous_filename?.match(path)
      )
    );

    if (someFilesMatchRequired) {
      return false;
    }
  }

  const someFilesNotSkippable = prChanges.some(
    (change) =>
      !skippablePaths.some(
        (path) =>
          change.filename.match(path) &&
          (!change.previous_filename || change.previous_filename.match(path))
      )
  );

  return !someFilesNotSkippable;
};

export const doAllChangesMatch = async (path: RegExp, changes?: ChangedFile[]) => {
  const prChanges = changes ?? (await getPrChangesCached());

  if (prChanges.length >= 3000) {
    return false;
  }

  const allChangesMatch = prChanges.every(
    (change) =>
      change.filename.match(path) &&
      (!change.previous_filename || change.previous_filename.match(path))
  );

  return allChangesMatch;
};

export const doAnyChangesMatch = async (requiredPaths: RegExp[], changes?: ChangedFile[]) => {
  const prChanges = changes ?? (await getPrChangesCached());

  if (prChanges.length >= 3000) {
    return true;
  }

  const anyFilesMatchRequired = requiredPaths.some((path) =>
    prChanges.some((change) => change.filename.match(path) || change.previous_filename?.match(path))
  );

  return anyFilesMatchRequired;
};

const getPrContext = (
  owner = process.env.GITHUB_PR_BASE_OWNER,
  repo = process.env.GITHUB_PR_BASE_REPO,
  prNumber: undefined | string | number = process.env.GITHUB_PR_NUMBER
) => {
  if (!owner || !repo || !prNumber) {
    throw Error("Couldn't retrieve Github PR info from environment variables");
  }
  return {
    owner,
    repo,
    pull_number: typeof prNumber === 'number' ? prNumber : parseInt(prNumber, 10),
  };
};

/** The PR's current labels, read live (unlike the GITHUB_PR_LABELS snapshot taken at build start). */
export const getLivePrLabels = async (): Promise<string[]> => {
  const { owner, repo, pull_number: issueNumber } = getPrContext();
  const labels = await github.paginate(github.issues.listLabelsOnIssue, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  return labels.map(({ name }) => name);
};

/** The PR's commit SHAs, oldest first (GitHub returns at most 250). */
export const getPrCommitShas = async (): Promise<string[]> => {
  const commits = await github.paginate(github.pulls.listCommits, {
    ...getPrContext(),
    per_page: 100,
  });
  return commits.map(({ sha }) => sha);
};

/** The latest commit status with `context` on `sha`, if any. */
export const getCommitStatus = async (sha: string, context: string) => {
  const { owner, repo } = getPrContext();
  // The combined status holds the latest status per context, unlike the paginated history.
  const { data } = await github.repos.getCombinedStatusForRef({
    owner,
    repo,
    ref: sha,
    per_page: 100,
  });
  return data.statuses.find((status) => status.context === context);
};

// GitHub truncates a comparison's file list at this many files.
const COMPARE_FILES_LIMIT = 300;

/** Files changed between two commits, or `undefined` when GitHub truncated the list. */
export const getChangedFilesBetween = async (
  baseSha: string,
  headSha: string
): Promise<string[] | undefined> => {
  const { owner, repo } = getPrContext();
  const { data } = await github.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${baseSha}...${headSha}`,
  });
  const files = data.files ?? [];
  if (files.length >= COMPARE_FILES_LIMIT) {
    return undefined;
  }
  return files.flatMap(({ filename, previous_filename: previousFilename }) =>
    previousFilename ? [filename, previousFilename] : [filename]
  );
};

/** A text file's content on a branch of the repository, read through the API. */
export const getFileOnBranch = async (
  path: string,
  ref: string,
  owner = process.env.GITHUB_PR_BASE_OWNER || 'elastic',
  repo = process.env.GITHUB_PR_BASE_REPO || 'kibana'
): Promise<string> => {
  const { data } = await github.repos.getContent({ owner, repo, path, ref });
  if (Array.isArray(data) || data.type !== 'file' || !('content' in data)) {
    throw new Error(`${path} is not a file on ${ref}`);
  }
  return Buffer.from(data.content, 'base64').toString('utf-8');
};

/** Posts a commit status, e.g. a non-Buildkite PR check. */
export function setCommitStatus(
  {
    sha,
    state,
    context,
    description,
    targetUrl,
  }: {
    sha: string;
    state: 'error' | 'failure' | 'pending' | 'success';
    context: string;
    description: string;
    targetUrl?: string;
  },
  owner = process.env.GITHUB_PR_BASE_OWNER || 'elastic',
  repo = process.env.GITHUB_PR_BASE_REPO || 'kibana'
) {
  return github.repos.createCommitStatus({
    owner,
    repo,
    sha,
    state,
    context,
    description,
    target_url: targetUrl,
  });
}

export function addComment(
  comment: string,
  owner = process.env.GITHUB_PR_BASE_OWNER,
  repo = process.env.GITHUB_PR_BASE_REPO,
  prNumber: undefined | string | number = process.env.GITHUB_PR_NUMBER,
  signal?: AbortSignal
) {
  if (!owner || !repo || !prNumber) {
    throw Error(
      "Couldn't retrieve Github PR info from environment variables in order to add a comment"
    );
  }

  return github.issues.createComment({
    owner,
    repo,
    issue_number: typeof prNumber === 'number' ? prNumber : parseInt(prNumber, 10),
    body: comment,
    request: { signal },
  });
}

export async function upsertComment(
  messageOpts: {
    commentBody: string;
    commentContext: string;
    clearPrevious: boolean;
    // When false, only an existing comment is updated; nothing is posted if there is none.
    createIfMissing?: boolean;
    // Aborts the GitHub requests, so a stalled request can't keep the process alive.
    signal?: AbortSignal;
  },
  owner = process.env.GITHUB_PR_BASE_OWNER,
  repo = process.env.GITHUB_PR_BASE_REPO,
  prNumber: undefined | string | number = process.env.GITHUB_PR_NUMBER
) {
  const {
    commentBody,
    commentContext,
    clearPrevious,
    createIfMissing = true,
    signal,
  } = messageOpts;
  if (!owner || !repo || !prNumber) {
    throw Error(
      "Couldn't retrieve Github PR info from environment variables in order to add a comment"
    );
  }
  if (!commentContext) {
    throw Error('Comment context is required when updating a comment');
  }

  const commentMarker = `<!-- ${KIBANA_COMMENT_SIGIL}:${commentContext} -->`;
  const body = `${commentMarker}\n${commentBody}`;

  const existingComment = (
    await github.paginate(github.issues.listComments, {
      owner,
      repo,
      issue_number: typeof prNumber === 'number' ? prNumber : parseInt(prNumber, 10),
      request: { signal },
    })
  ).find((comment) => comment.body?.includes(commentMarker));

  if (!existingComment) {
    return createIfMissing ? addComment(body, owner, repo, prNumber, signal) : undefined;
  } else if (clearPrevious) {
    await github.issues.deleteComment({
      owner,
      repo,
      comment_id: existingComment.id,
      request: { signal },
    });
    return addComment(body, owner, repo, prNumber, signal);
  } else {
    return github.issues.updateComment({
      owner,
      repo,
      comment_id: existingComment.id,
      body,
      request: { signal },
    });
  }
}

export function getGithubClient() {
  return github;
}
