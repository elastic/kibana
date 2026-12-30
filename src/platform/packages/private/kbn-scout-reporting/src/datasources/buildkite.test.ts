/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BuildkiteMetadata } from './buildkite';

describe('buildkite metadata', () => {
  const originalEnv = process.env;

  // `buildkite` is resolved at import time, so each case needs a fresh module registry.
  const loadMetadata = async (env: Record<string, string>): Promise<BuildkiteMetadata> => {
    const nextEnv = { ...originalEnv };
    // Drop inherited values so the assertions hold when these tests run on Buildkite themselves.
    delete nextEnv.BUILDKITE;
    delete nextEnv.BUILDKITE_RETRY_COUNT;
    delete nextEnv.BUILDKITE_BRANCH;
    delete nextEnv.BUILDKITE_PULL_REQUEST_BASE_BRANCH;
    delete nextEnv.GITHUB_PR_TARGET_BRANCH;
    delete nextEnv.GITHUB_PR_MERGE_BASE_TIMESTAMP;
    delete nextEnv.MERGE_QUEUE_TARGET_BRANCH;

    process.env = { ...nextEnv, ...env };
    jest.resetModules();
    return (await import('./buildkite')).buildkite;
  };

  afterEach(() => {
    process.env = originalEnv;
  });

  it('reports retry_count 0 on the original run', async () => {
    const metadata = await loadMetadata({ BUILDKITE: 'true', BUILDKITE_RETRY_COUNT: '0' });
    expect(metadata.retry_count).toBe(0);
  });

  it('reports how many times the job was retried', async () => {
    expect(
      (await loadMetadata({ BUILDKITE: 'true', BUILDKITE_RETRY_COUNT: '1' })).retry_count
    ).toBe(1);
    expect(
      (await loadMetadata({ BUILDKITE: 'true', BUILDKITE_RETRY_COUNT: '2' })).retry_count
    ).toBe(2);
  });

  it('falls back to 0 when BUILDKITE_RETRY_COUNT is missing or malformed', async () => {
    expect((await loadMetadata({ BUILDKITE: 'true' })).retry_count).toBe(0);
    expect((await loadMetadata({ BUILDKITE: 'true', BUILDKITE_RETRY_COUNT: '' })).retry_count).toBe(
      0
    );
  });

  it('is not reported outside Buildkite', async () => {
    const metadata = await loadMetadata({ BUILDKITE_RETRY_COUNT: '1' });
    expect(metadata.retry_count).toBeUndefined();
  });

  describe('merge_base_timestamp', () => {
    it('records the PR merge base commit time in UTC', async () => {
      const metadata = await loadMetadata({
        BUILDKITE: 'true',
        GITHUB_PR_MERGE_BASE_TIMESTAMP: '2026-04-15T10:30:00+02:00',
      });
      expect(metadata.merge_base_timestamp).toBe('2026-04-15T08:30:00.000Z');
    });

    it('omits missing or invalid timestamps from events', async () => {
      const missing = await loadMetadata({ BUILDKITE: 'true' });
      const invalid = await loadMetadata({
        BUILDKITE: 'true',
        GITHUB_PR_MERGE_BASE_TIMESTAMP: 'invalid',
      });
      expect(missing.merge_base_timestamp).toBeUndefined();
      expect(invalid.merge_base_timestamp).toBeUndefined();
    });
  });

  describe('target_branch', () => {
    it('uses the PR target branch on pull request builds', async () => {
      const metadata = await loadMetadata({
        BUILDKITE: 'true',
        BUILDKITE_BRANCH: 'someone:fix-foo',
        GITHUB_PR_TARGET_BRANCH: '9.2',
      });
      expect(metadata.target_branch).toBe('9.2');
    });

    it('uses the merge queue target branch on merge queue builds', async () => {
      const metadata = await loadMetadata({
        BUILDKITE: 'true',
        BUILDKITE_BRANCH: 'gh-readonly-queue/main/pr-123-abc',
        MERGE_QUEUE_TARGET_BRANCH: 'main',
      });
      expect(metadata.target_branch).toBe('main');
    });

    it('uses the Buildkite pull request base branch when no target branch is set', async () => {
      const metadata = await loadMetadata({
        BUILDKITE: 'true',
        BUILDKITE_BRANCH: 'someone:fix-foo',
        BUILDKITE_PULL_REQUEST_BASE_BRANCH: '8.19',
      });
      expect(metadata.target_branch).toBe('8.19');
    });

    it('falls back to the build branch', async () => {
      const metadata = await loadMetadata({ BUILDKITE: 'true', BUILDKITE_BRANCH: 'main' });
      expect(metadata.target_branch).toBe('main');
    });

    it('is not reported outside Buildkite', async () => {
      const metadata = await loadMetadata({ GITHUB_PR_TARGET_BRANCH: 'main' });
      expect(metadata.target_branch).toBeUndefined();
    });
  });
});
