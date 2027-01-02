/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadManifest, loadSamples } from '../fixtures/load_corpus';
import { buildReportSpecs } from '../fixtures/report_documents';
import { HUNT_REPORTS_PER_PHASE } from './phases';
import { selectChains } from './select_chains';

const specs = buildReportSpecs(loadManifest(), loadSamples(), 'A');

describe('selectChains', () => {
  it.each([undefined, '', ' , '])('keeps the full sweep when the setting is %p', (requested) => {
    const selected = selectChains(specs, requested);
    expect(selected.chains).toBeNull();
    expect(selected.specs).toHaveLength(HUNT_REPORTS_PER_PHASE);
  });

  it('keeps the IoC and behaviour report of one chain and drops the decoys', () => {
    const selected = selectChains(specs, 'linux-curl');
    expect(selected.chains).toEqual(['linux-curl']);
    expect(selected.specs.map(({ runKey }) => runKey)).toEqual([
      'R-ioc[linux-curl]',
      'R-beh[linux-curl]',
      'R-confirm[linux-curl]',
    ]);
  });

  it('accepts several chains and ignores spaces and repeats', () => {
    const selected = selectChains(specs, ' linux-curl, bits-mshta,linux-curl ');
    expect(selected.chains).toEqual(['linux-curl', 'bits-mshta']);
    expect(selected.specs).toHaveLength(6);
  });

  it('throws on an unknown chain, even next to a known one', () => {
    expect(() => selectChains(specs, 'linux-curl,linux-crul')).toThrow(
      /unknown chains: linux-crul\. Known: bits-mshta, cloud-identity, linux-curl/
    );
  });
});
