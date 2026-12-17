/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readE1Events, toolCallEvents } from '../../test_utils/triager_case';
import { DETECTION_READ_CASE_EVIDENCE_TOOL_ID } from '../../tools/detection_read_case_evidence/tool';
import { LOOKUP_SERVICE_TOPOLOGY_TOOL_ID } from '../../tools/lookup_service_topology/tool';
import { createToolReadCollector } from './collect_tool_reads';

type RunEvent = Parameters<ReturnType<typeof createToolReadCollector>['onEvent']>[0];

const lookup = (callId: string, name: string, data: object) =>
  toolCallEvents({ callId, toolId: LOOKUP_SERVICE_TOPOLOGY_TOOL_ID, params: { name }, data });

const collect = (events: object[]) => {
  const collector = createToolReadCollector();
  events.forEach((event) => collector.onEvent(event as RunEvent));
  return collector.reads();
};

describe('createToolReadCollector', () => {
  it("records the rows detection_read_case_evidence returned and each lookup's answer by the name asked", () => {
    expect(
      collect([
        ...readE1Events(),
        ...lookup('call-1', ' checkout ', { status: 'read', in_topology: true }),
        ...lookup('call-2', 'nowhere', { status: 'read', in_topology: false }),
        ...lookup('call-3', 'unmapped', { status: 'read', in_topology: null }),
      ])
    ).toEqual({
      returnedRows: { E1: 2 },
      dependencyLookups: { checkout: true, nowhere: false, unmapped: null },
    });
  });

  it('records nothing for a tool result that returned no rows or no case', () => {
    expect(
      collect([
        ...toolCallEvents({
          callId: 'call-e2',
          toolId: DETECTION_READ_CASE_EVIDENCE_TOOL_ID,
          params: { evidence_id: 'E2' },
          data: { status: 'empty', evidence_id: 'E2' },
        }),
        ...lookup('call-1', 'checkout', { status: 'no_case' }),
      ])
    ).toEqual({ returnedRows: {}, dependencyLookups: {} });
  });
});
