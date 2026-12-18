/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readdirSync } from 'fs';
import { RECORDINGS_DIR } from '../distributor/load_recording';
import { loadRecordingFiles } from '../recordings';

describe.each(readdirSync(RECORDINGS_DIR))('recorded metrics of %s', (recording) => {
  const { documents, metricTemplates } = loadRecordingFiles(recording);

  it('has documents', () => {
    expect(documents.length).toBeGreaterThan(0);
  });

  it('names a dynamic template for every metric of every document', () => {
    const metricNames = new Set(documents.flatMap(({ metrics }) => Object.keys(metrics ?? {})));

    expect([...metricNames].filter((name) => !metricTemplates[name])).toStrictEqual([]);
  });

  it('replays every duration as an exponential histogram', () => {
    const durations = Object.entries(metricTemplates).filter(([name]) =>
      name.endsWith('.duration')
    );

    expect(durations.map(([, template]) => template)).toStrictEqual(
      durations.map(() => 'exponential_histogram')
    );
  });
});
