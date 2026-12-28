/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Buildkite info
 */
export interface BuildkiteMetadata {
  branch?: string;
  target_branch?: string;
  pull_request_number?: number;
  commit?: string;
  job_id?: string;
  retry_count?: number;
  message?: string;
  build: {
    id?: string;
    number?: string;
    url?: string;
  };
  pipeline: {
    id?: string;
    name?: string;
    slug?: string;
  };
  agent: {
    name?: string;
  };
  group: {
    id?: string;
    key?: string;
    label?: string;
  };
  step: {
    id?: string;
    key?: string;
    label?: string;
  };
  command?: string;
  triggered_from_build: {
    id?: string;
    number?: string;
    pipeline_slug?: string;
  };
}

const pullRequestNumber = (): number | undefined => {
  const value = process.env.GITHUB_PR_NUMBER || process.env.BUILDKITE_PULL_REQUEST;
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : undefined;
};

const parseRetryCount = (value: string | undefined): number => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};

/**
 * Buildkite information extracted from environment variables
 *
 * This object is empty if the process is not running in a Buildkite pipeline.
 */
export const buildkite: BuildkiteMetadata =
  process.env.BUILDKITE === 'true'
    ? {
        branch: process.env.BUILDKITE_BRANCH,
        pull_request_number: pullRequestNumber(),
        target_branch:
          process.env.GITHUB_PR_TARGET_BRANCH ||
          process.env.MERGE_QUEUE_TARGET_BRANCH ||
          process.env.BUILDKITE_PULL_REQUEST_BASE_BRANCH ||
          process.env.BUILDKITE_BRANCH,
        commit: process.env.BUILDKITE_COMMIT,
        job_id: process.env.BUILDKITE_JOB_ID,
        retry_count: parseRetryCount(process.env.BUILDKITE_RETRY_COUNT),
        build: {
          id: process.env.BUILDKITE_BUILD_ID,
          number: process.env.BUILDKITE_BUILD_NUMBER,
          url: process.env.BUILDKITE_BUILD_URL,
        },
        pipeline: {
          id: process.env.BUILDKITE_PIPELINE_ID,
          name: process.env.BUILDKITE_PIPELINE_NAME,
          slug: process.env.BUILDKITE_PIPELINE_SLUG,
        },
        agent: {
          name: process.env.BUILDKITE_AGENT_NAME,
        },
        group: {
          id: process.env.BUILDKITE_GROUP_ID,
          key: process.env.BUILDKITE_GROUP_KEY,
          label: process.env.BUILDKITE_GROUP_LABEL,
        },
        step: {
          id: process.env.BUILDKITE_STEP_ID,
          key: process.env.BUILDKITE_STEP_KEY,
          label: process.env.BUILDKITE_LABEL,
        },
        command: process.env.BUILDKITE_COMMAND,
        triggered_from_build: {
          id: process.env.BUILDKITE_TRIGGERED_FROM_BUILD_ID,
          number: process.env.BUILDKITE_TRIGGERED_FROM_BUILD_NUMBER,
          pipeline_slug: process.env.BUILDKITE_TRIGGERED_FROM_BUILD_PIPELINE_SLUG,
        },
      }
    : {
        build: {},
        pipeline: {},
        agent: {},
        group: {},
        step: {},
        triggered_from_build: {},
      };
