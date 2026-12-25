/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { assertUpgradeHappened, type StackIdentity } from './stack_identity';

const before: StackIdentity = {
  kibanaVersion: '8.19.26',
  esVersion: '8.19.26',
  esClusterUuid: 'cluster-1',
};
const after: StackIdentity = {
  kibanaVersion: '9.7.0',
  esVersion: '9.7.0',
  esClusterUuid: 'cluster-1',
};

describe('assertUpgradeHappened', () => {
  it('accepts a newer version on the same cluster', () => {
    expect(() => assertUpgradeHappened(before, after)).not.toThrow();
  });

  it('rejects another cluster, which means the old data was not used', () => {
    expect(() => assertUpgradeHappened(before, { ...after, esClusterUuid: 'cluster-2' })).toThrow(
      /Not the same Elasticsearch cluster/
    );
  });

  it('rejects a Kibana that did not change version', () => {
    expect(() =>
      assertUpgradeHappened(before, { ...after, kibanaVersion: before.kibanaVersion })
    ).toThrow(/Kibana is still on 8.19.26/);
  });

  it('rejects an Elasticsearch that did not change version', () => {
    expect(() => assertUpgradeHappened(before, { ...after, esVersion: before.esVersion })).toThrow(
      /Elasticsearch is still on 8.19.26/
    );
  });
});
