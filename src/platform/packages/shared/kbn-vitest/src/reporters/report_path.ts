/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

const getCiParallelProcessPrefix = (): string => {
  const job = process.env.JOB ? `job-${process.env.JOB}-` : '';
  const num = process.env.CI_PARALLEL_PROCESS_NUMBER
    ? `worker-${process.env.CI_PARALLEL_PROCESS_NUMBER}-`
    : '';
  return `${job}${num}`;
};

/** Computes a JUnit report output path matching Kibana's CI artifact collection layout. */
export const getJunitReportPath = (
  rootDirectory: string,
  reportName: string,
  counter?: number
): string => {
  const buildkiteSuffix = process.env.BUILDKITE_JOB_ID
    ? `-bk__${process.env.BUILDKITE_JOB_ID}`
    : '';

  return Path.resolve(
    rootDirectory,
    'target/junit',
    process.env.JOB || '.',
    `TEST-${getCiParallelProcessPrefix()}${reportName}${
      counter ? `-${counter}` : ''
    }${buildkiteSuffix}.xml`
  );
};

/** Finds an unused JUnit XML path by incrementing a numeric suffix if needed. */
export const getUniqueJunitReportPath = (
  rootDirectory: string,
  reportName: string,
  counter?: number
): string => {
  const targetPath = getJunitReportPath(rootDirectory, reportName, counter);
  return Fs.existsSync(targetPath)
    ? getUniqueJunitReportPath(rootDirectory, reportName, (counter ?? 0) + 1)
    : targetPath;
};
