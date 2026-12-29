/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { partitionAutoApprovedApis } from './auto_approved_apis';

describe('partitionAutoApprovedApis', () => {
  it('drops read-only identifiers and keeps state-changing ones', async () => {
    const { requiresApproval, notRequired, destructive } = await partitionAutoApprovedApis([
      { target: 'elasticsearch', api: 'indices.delete' },
      { target: 'elasticsearch', api: 'indices.get' },
      { target: 'kibana', api: 'agent-builder.put-agent-builder-agents-id' },
      { target: 'kibana', api: 'agent-builder.get-agent-builder-agents-id' },
    ]);

    expect(requiresApproval).toEqual([
      { target: 'elasticsearch', api: 'indices.delete' },
      { target: 'kibana', api: 'agent-builder.put-agent-builder-agents-id' },
    ]);
    expect(notRequired).toEqual([
      { target: 'elasticsearch', api: 'indices.get' },
      { target: 'kibana', api: 'agent-builder.get-agent-builder-agents-id' },
    ]);
    expect(destructive).toEqual([
      { target: 'elasticsearch', api: 'indices.delete' },
      { target: 'kibana', api: 'agent-builder.put-agent-builder-agents-id' },
    ]);
  });

  it('keeps non-destructive write APIs in the grant without marking them destructive', async () => {
    const { requiresApproval, notRequired, destructive } = await partitionAutoApprovedApis([
      { target: 'elasticsearch', api: 'indices.create' },
      { target: 'kibana', api: 'workflows.post-workflows-workflow' },
    ]);

    expect(requiresApproval).toEqual([
      { target: 'elasticsearch', api: 'indices.create' },
      { target: 'kibana', api: 'workflows.post-workflows-workflow' },
    ]);
    expect(notRequired).toEqual([]);
    expect(destructive).toEqual([]);
  });

  it('keeps wildcards without resolving what they cover', async () => {
    const { requiresApproval, notRequired, destructive } = await partitionAutoApprovedApis([
      { target: 'elasticsearch', api: '*' },
      { target: 'kibana', api: 'alerting.*' },
    ]);

    expect(requiresApproval).toEqual([
      { target: 'elasticsearch', api: '*' },
      { target: 'kibana', api: 'alerting.*' },
    ]);
    expect(notRequired).toEqual([]);
    expect(destructive).toEqual([
      { target: 'elasticsearch', api: '*' },
      { target: 'kibana', api: 'alerting.*' },
    ]);
  });

  it('lists wildcards ahead of the state-changing identifiers requested alongside them', async () => {
    const { requiresApproval, notRequired, destructive } = await partitionAutoApprovedApis([
      { target: 'elasticsearch', api: 'indices.delete' },
      { target: 'elasticsearch', api: 'indices.get' },
      { target: 'kibana', api: 'alerting.*' },
    ]);

    expect(requiresApproval).toEqual([
      { target: 'kibana', api: 'alerting.*' },
      { target: 'elasticsearch', api: 'indices.delete' },
    ]);
    expect(notRequired).toEqual([{ target: 'elasticsearch', api: 'indices.get' }]);
    expect(destructive).toEqual([
      { target: 'kibana', api: 'alerting.*' },
      { target: 'elasticsearch', api: 'indices.delete' },
    ]);
  });

  it('keeps an identifier it cannot load, so a registry failure never narrows a grant', async () => {
    const { requiresApproval, notRequired, destructive } = await partitionAutoApprovedApis([
      { target: 'elasticsearch', api: 'indices.does-not-exist' },
    ]);

    expect(requiresApproval).toEqual([{ target: 'elasticsearch', api: 'indices.does-not-exist' }]);
    expect(notRequired).toEqual([]);
    expect(destructive).toEqual([{ target: 'elasticsearch', api: 'indices.does-not-exist' }]);
  });
});
