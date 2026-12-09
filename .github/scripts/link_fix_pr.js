/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// gh-aw escapes `_` as `\_` when it posts the comment, so match both forms.
const URL_PLACEHOLDER = /%%FIX\\?_PR\\?_URL%%/g;
const BADGE_PLACEHOLDER = /%%FIX\\?_PR\\?_BADGE%%/g;

/** Replace the fix PR placeholders in a comment body, escaped or not. */
const fillFixPrPlaceholders = ({ body, owner, repo, prNumber, prUrl }) => {
  // Live PR-state badge (open/draft/merged/closed) linking to the fix PR.
  const badge = `[<img src="https://img.shields.io/github/pulls/detail/state/${owner}/${repo}/${prNumber}">](${prUrl})`;
  return body.replace(URL_PLACEHOLDER, () => prUrl).replace(BADGE_PLACEHOLDER, () => badge);
};

/** Fill the placeholders the fixer left in its outcome comment with the fix PR link and badge. */
const linkFixPr = async ({ github, core, owner, repo, commentId, prNumber, prUrl }) => {
  if (!prUrl || !prNumber || !Number.isSafeInteger(commentId) || commentId <= 0) {
    core.info('Missing PR URL, PR number, or comment id; nothing to do.');
    return;
  }

  const { data: comment } = await github.rest.issues.getComment({
    owner,
    repo,
    comment_id: commentId,
  });
  const body = comment.body || '';
  const updated = fillFixPrPlaceholders({ body, owner, repo, prNumber, prUrl });
  if (updated === body) {
    core.info('No fix-PR placeholders found; nothing to do.');
    return;
  }

  await github.rest.issues.updateComment({ owner, repo, comment_id: commentId, body: updated });
  core.info(`Filled fix-PR placeholders for #${prNumber} in comment ${commentId}.`);
};

module.exports = { fillFixPrPlaceholders, linkFixPr };
