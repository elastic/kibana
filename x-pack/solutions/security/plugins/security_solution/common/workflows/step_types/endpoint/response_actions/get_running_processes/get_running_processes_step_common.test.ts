/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { parse } from 'yaml';
import {
  GET_RUNNING_PROCESSES_DEFAULT_MAX_PROCESSES,
  buildProcessListEntryShape,
} from '../process_list';
import {
  GetRunningProcessesStepId,
  getRunningProcessesInputSchema,
  getRunningProcessesOutputSchema,
  getRunningProcessesStepCommonDefinition,
} from './get_running_processes_step_common';

describe('get_running_processes_step_common', () => {
  const input = { endpoint_ids: ['host'] };
  const entry = { pid: '0', user: '', command: '', entity_id: 'entity' };
  const output = (fields = {}) => ({
    status: 'success',
    action_ids: ['action'],
    started_at: '2026-12-17T10:00:00.000Z',
    dropped_endpoint_ids: [],
    results: [{ endpoint_id: 'host', agent_type: 'endpoint', status: 'success', ...fields }],
  });

  it.each([0, 1001, 1.5, 'abc', '0', '1001'])('rejects max_processes %j', (maxProcesses) => {
    expect(
      getRunningProcessesInputSchema.safeParse({ ...input, max_processes: maxProcesses }).success
    ).toBe(false);
  });
  it.each([1, 1000, '10'])('accepts and normalizes max_processes %j', (maxProcesses) => {
    expect(
      getRunningProcessesInputSchema.parse({ ...input, max_processes: maxProcesses }).max_processes
    ).toBe(Number(maxProcesses));
  });
  it('pins the default without inserting it in parsed input', () => {
    expect(GET_RUNNING_PROCESSES_DEFAULT_MAX_PROCESSES).toBe(100);
    expect(getRunningProcessesInputSchema.parse(input)).toEqual(input);
  });
  it('allows 25 hosts and rejects 26', () => {
    const hosts = Array.from({ length: 26 }, (_, index) => `host-${index}`);
    expect(
      getRunningProcessesInputSchema.safeParse({ endpoint_ids: hosts.slice(0, 25) }).success
    ).toBe(true);
    expect(getRunningProcessesInputSchema.safeParse({ endpoint_ids: hosts }).success).toBe(false);
  });
  it('uses the retrieve wait limit', () => {
    expect(
      getRunningProcessesInputSchema.safeParse({ ...input, wait_timeout: '24h' }).success
    ).toBe(true);
    expect(
      getRunningProcessesInputSchema.safeParse({ ...input, wait_timeout: '25h' }).success
    ).toBe(false);
  });
  it('preserves optional process fields and limits list size', () => {
    const fields = {
      process_count: 1500,
      processes: Array(1000).fill(entry),
      processes_truncated: true,
    };
    expect(getRunningProcessesOutputSchema.parse(output(fields))).toEqual(output(fields));
    expect(getRunningProcessesOutputSchema.parse(output())).toEqual(output());
    expect(
      getRunningProcessesOutputSchema.safeParse(output({ processes: Array(1001).fill(entry) }))
        .success
    ).toBe(false);
    expect(
      getRunningProcessesOutputSchema.safeParse(output({ processes_truncated: false })).success
    ).toBe(false);
    for (const processCount of [-1, 1.5]) {
      expect(
        getRunningProcessesOutputSchema.safeParse(output({ process_count: processCount })).success
      ).toBe(false);
    }
  });
  it('bounds string process fields and keeps pid a string', () => {
    const schema = z.object(buildProcessListEntryShape());
    expect(schema.parse(entry)).toEqual(entry);
    expect(
      schema.safeParse({ pid: 'x'.repeat(32), user: 'u'.repeat(256), command: 'c'.repeat(1024) })
        .success
    ).toBe(true);
    for (const fields of [
      { pid: 42 },
      { pid: '' },
      { pid: 'x'.repeat(33) },
      { user: 'u'.repeat(257) },
      { command: 'c'.repeat(1025) },
      { entity_id: '' },
      { entity_id: 'e'.repeat(257) },
    ]) {
      expect(schema.safeParse({ ...entry, ...fields }).success).toBe(false);
    }
  });
  it('defines a tech preview step with one documented foreach example', () => {
    expect(GetRunningProcessesStepId).toBe('security.getRunningProcesses');
    expect(getRunningProcessesStepCommonDefinition).toMatchObject({
      id: GetRunningProcessesStepId,
      stability: 'tech_preview',
    });
    expect(getRunningProcessesStepCommonDefinition.inputSchema).toBe(
      getRunningProcessesInputSchema
    );
    expect(getRunningProcessesStepCommonDefinition.outputSchema).toBe(
      getRunningProcessesOutputSchema
    );
    const { details, examples } = getRunningProcessesStepCommonDefinition.documentation ?? {};
    for (const text of [
      'default 30m, max 24h',
      'settings.timeout',
      'max_processes',
      '25',
      'process_count',
      'processes_truncated',
      'RESULT_TOO_LARGE can mean the action ran on every host but its results could not be read',
      'security.killProcess',
      'on-failure.retry',
      'Enterprise',
      'DISPATCH_UNCONFIRMED',
    ]) {
      expect(details).toContain(text);
    }
    expect(examples).toHaveLength(1);
    const yaml = /```yaml\n([\s\S]*?)```/.exec(examples?.[0] ?? '')?.[1] ?? '';
    expect(parse(yaml)).toMatchObject([
      { name: 'ps', type: GetRunningProcessesStepId },
      { type: 'foreach', foreach: '${{ steps.ps.output.results[0].processes | compact }}' },
    ]);
  });
});
