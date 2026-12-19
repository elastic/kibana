/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RequestAdapter } from '@kbn/inspector-plugin/public';
import { syncInspectorRequests } from './sync_inspector_requests';

describe('syncInspectorRequests', () => {
  it('keeps a stable target current without following a source reset', () => {
    const source = new RequestAdapter();
    const target = new RequestAdapter();
    source.start('Visualization', { id: 'histogram' }).ok({ json: { took: 1 } });

    syncInspectorRequests(source, target);
    const onChange = jest.fn();
    target.on('change', onChange);

    source.reset();
    expect(target.getRequests().map((request) => request.name)).toEqual(['Visualization']);
    expect(onChange).not.toHaveBeenCalled();

    source.start('Visualization', { id: 'refreshed' }).ok({ json: { took: 2 } });
    syncInspectorRequests(source, target);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(target.getRequests().map((request) => request.id)).toEqual(['refreshed']);
  });

  it('clears the target when the source has no requests', () => {
    const target = new RequestAdapter();
    const source = new RequestAdapter();
    source.start('Visualization', { id: 'histogram' }).ok({});
    syncInspectorRequests(source, target);

    syncInspectorRequests(undefined, target);

    expect(target.getRequests()).toEqual([]);
  });
});
