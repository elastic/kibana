/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// These scripts run via actions/github-script outside the Jest project, so
// they use Node's built-in runner:
//   node --test .github/scripts/link_fix_pr.test.js

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { fillFixPrPlaceholders, linkFixPr } = require('./link_fix_pr');

const owner = 'elastic';
const repo = 'kibana';
const prNumber = '308403';
const prUrl = 'https://github.com/elastic/kibana/pull/308403';
const commentId = 7290002278;
const params = { owner, repo, commentId, prNumber, prUrl };
const badge = `[<img src="https://img.shields.io/github/pulls/detail/state/${owner}/${repo}/${prNumber}">](${prUrl})`;

const PLAIN_BODY = [
  '### ➡️ A fix PR is ready for review: %%FIX_PR_URL%%',
  '',
  'The suite now turns on the flag at runtime.',
  '',
  '%%FIX_PR_BADGE%%',
].join('\n');

// What gh-aw v1.2.2 actually posts: `_` escaped as `\_`.
const ESCAPED_BODY = [
  '### ➡️ A fix PR is ready for review: %%FIX\\_PR\\_URL%%',
  '',
  'The suite now turns on the flag at runtime.',
  '',
  '%%FIX\\_PR\\_BADGE%%',
].join('\n');

const EXPECTED_BODY = [
  `### ➡️ A fix PR is ready for review: ${prUrl}`,
  '',
  'The suite now turns on the flag at runtime.',
  '',
  badge,
].join('\n');

const createCore = () => {
  const messages = [];
  return { info: (message) => messages.push(message), messages };
};

const createGithub = (body) => {
  const calls = { getComment: [], updateComment: [] };
  return {
    calls,
    rest: {
      issues: {
        getComment: async (request) => {
          calls.getComment.push(request);
          return { data: { body } };
        },
        updateComment: async (request) => {
          calls.updateComment.push(request);
          return { data: {} };
        },
      },
    },
  };
};

test('fillFixPrPlaceholders fills the plain placeholders', () => {
  assert.equal(
    fillFixPrPlaceholders({ body: PLAIN_BODY, owner, repo, prNumber, prUrl }),
    EXPECTED_BODY
  );
});

test('fillFixPrPlaceholders fills the placeholders gh-aw escaped', () => {
  assert.equal(
    fillFixPrPlaceholders({ body: ESCAPED_BODY, owner, repo, prNumber, prUrl }),
    EXPECTED_BODY
  );
});

test('fillFixPrPlaceholders fills a mix of plain and escaped placeholders', () => {
  const body = '%%FIX\\_PR\\_URL%%\n\n%%FIX_PR_BADGE%%\n\n%%FIX_PR_URL%%\n\n%%FIX\\_PR\\_BADGE%%';
  assert.equal(
    fillFixPrPlaceholders({ body, owner, repo, prNumber, prUrl }),
    `${prUrl}\n\n${badge}\n\n${prUrl}\n\n${badge}`
  );
});

test('fillFixPrPlaceholders leaves a body without placeholders unchanged', () => {
  const body = '### ➡️ A fix PR is ready for review: https://github.com/elastic/kibana/pull/1';
  assert.equal(fillFixPrPlaceholders({ body, owner, repo, prNumber, prUrl }), body);
});

test('linkFixPr updates a comment with escaped placeholders with the PR URL and badge', async () => {
  const github = createGithub(ESCAPED_BODY);
  await linkFixPr({ github, core: createCore(), ...params });

  assert.deepEqual(github.calls.getComment, [{ owner, repo, comment_id: commentId }]);
  assert.deepEqual(github.calls.updateComment, [
    { owner, repo, comment_id: commentId, body: EXPECTED_BODY },
  ]);
});

test('linkFixPr updates a comment with plain placeholders with the PR URL and badge', async () => {
  const github = createGithub(PLAIN_BODY);
  await linkFixPr({ github, core: createCore(), ...params });

  assert.deepEqual(github.calls.updateComment, [
    { owner, repo, comment_id: commentId, body: EXPECTED_BODY },
  ]);
});

test('linkFixPr does not edit a comment that has no placeholders', async () => {
  const github = createGithub(EXPECTED_BODY);
  const core = createCore();
  await linkFixPr({ github, core, ...params });

  assert.equal(github.calls.updateComment.length, 0);
  assert.deepEqual(core.messages, ['No fix-PR placeholders found; nothing to do.']);
});

test('linkFixPr does nothing without a PR URL, PR number or comment id', async () => {
  for (const missing of [{ prUrl: '' }, { prNumber: '' }, { commentId: 0 }, { commentId: NaN }]) {
    const github = createGithub(PLAIN_BODY);
    await linkFixPr({ github, core: createCore(), ...params, ...missing });

    assert.equal(github.calls.getComment.length, 0);
    assert.equal(github.calls.updateComment.length, 0);
  }
});
