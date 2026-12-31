/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getVersionsFile } from '#pipeline-utils';

import {
  getArtifactBuildTriggers,
  getArtifactSnapshotPipelineTriggers,
  getESForwardPipelineTriggers,
  getArtifactStagingPipelineTriggers,
  getESForwardTestRunScope,
} from './pipeline.ts';

const versionsFile = getVersionsFile();

describe('pipeline trigger combinations', () => {
  it('should trigger the correct pipelines for "es-forward"', () => {
    const esForwardTriggers = getESForwardPipelineTriggers();
    // tests 7.17 against 8.x versions
    const targets = versionsFile.versions.filter((v) => v.currentMajor === true);

    expect(esForwardTriggers.length).toEqual(targets.length);

    expect(esForwardTriggers.every((trigger) => trigger.build?.branch === '7.17')).toBe(true);

    const targetedManifests = esForwardTriggers.map((t) => t.build?.env?.ES_SNAPSHOT_MANIFEST);
    targets.forEach((t) =>
      expect(targetedManifests).toContain(
        `https://storage.googleapis.com/kibana-ci-es-snapshots-daily/${t.version}/manifest-latest-verified.json`
      )
    );
  });

  it('should name the test run scope after the ES minor, not the patch version', () => {
    expect(getESForwardTestRunScope('9.4.10')).toBe('es-forward-compatibility-9.4');
    expect(getESForwardTestRunScope('9.7.0')).toBe('es-forward-compatibility-9.7');
  });

  it('should trigger the correct pipelines for "artifacts-snapshot"', () => {
    const snapshotTriggers = getArtifactSnapshotPipelineTriggers();
    // triggers for all open branches
    const branches = versionsFile.versions.map((v) => v.branch);

    expect(snapshotTriggers.length).toEqual(branches.length);

    branches.forEach((b) => {
      expect(snapshotTriggers.some((trigger) => trigger.build?.branch === b)).toBe(true);
    });
  });

  it('should trigger the correct pipelines for "artifacts-trigger"', () => {
    const triggerTriggers = getArtifactBuildTriggers();
    // all currentMajor+prevMinor branches
    const branches = versionsFile.versions
      .filter((v) => v.branch.match(/[0-9]{1,2}\.[0-9]{1,2}/))
      .filter((v) => v.branch !== '7.17')
      .map((v) => v.branch);

    expect(triggerTriggers.length).toEqual(branches.length);
    branches.forEach((b) => {
      expect(triggerTriggers.some((trigger) => trigger.build?.branch === b)).toBe(true);
    });
  });

  it('should trigger the correct pipelines for "artifacts-staging"', () => {
    const stagingTriggers = getArtifactStagingPipelineTriggers();
    // all branches that are not currentMajor+currentMinor
    const branches = versionsFile.versions
      .filter((v) => !v.currentMajor || !v.currentMinor)
      .map((v) => v.branch);

    expect(stagingTriggers.length).toEqual(branches.length);
    branches.forEach((b) => {
      expect(stagingTriggers.some((trigger) => trigger.build?.branch === b)).toBe(true);
    });
  });
});
