/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findForwardPids } from './port_forward';

const TARGET = {
  context: 'kind-streams',
  namespace: 'motel-ingest-collector',
  service: 'motel-ingest-collector',
  localPort: 14318,
  remotePort: 8443,
};

const FORWARD =
  'kubectl --context kind-streams -n motel-ingest-collector port-forward service/motel-ingest-collector 14318:8443';

describe('findForwardPids', () => {
  it('finds the processes that are this forward and nothing else', () => {
    const ps = [
      `  812 ${FORWARD}`,
      '  813 kubectl --context kind-streams -n motel-ingest-collector port-forward service/motel-ingest-collector 14319:8443',
      '  814 kubectl --context kind-other -n motel-ingest-collector port-forward service/motel-ingest-collector 14318:8443',
      '  815 python3 -c import time; time.sleep(600)',
      `27429 /usr/local/bin/${FORWARD}`,
      '',
    ].join('\n');

    expect(findForwardPids(ps, TARGET)).toEqual([812, 27429]);
  });

  it('finds none in empty output', () => {
    expect(findForwardPids('', TARGET)).toEqual([]);
  });
});
