/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreCasesTools, ToolResultType } from '@kbn/agent-builder-common';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  alertAttachErrorCount,
  createAlertAttachEvaluator,
  getAlertAttachCalls,
} from './case_attach_evaluators';

const log = { info: jest.fn() } as unknown as ToolingLog;

const BACKING_INDEX = '.internal.alerts-security.alerts-default-000001';
const PATTERN_ERROR = 'Cannot attach an alert through an index pattern: .alerts-security.alerts-*';

const addAlertsStep = (index: string, error?: string) => ({
  type: 'tool_call',
  tool_id: platformCoreCasesTools.manageAttachments,
  params: { mode: 'add_alerts', case_id: 'case-1', alerts: [{ alertId: 'alert-1', index }] },
  results: [
    error === undefined
      ? { type: ToolResultType.other, data: { case: { id: 'case-1' } } }
      : { type: ToolResultType.error, data: { message: error } },
  ],
});

const score = async (steps: unknown[]) =>
  (await createAlertAttachEvaluator(log).evaluate({ output: { steps } })).score;

describe('createAlertAttachEvaluator', () => {
  it('scores 1 for a successful attach through the exact backing index', async () => {
    expect(await score([addAlertsStep(BACKING_INDEX)])).toBe(1);
  });

  it('scores 0 when the attach named an index pattern', async () => {
    expect(await score([addAlertsStep('.alerts-security.alerts-*', PATTERN_ERROR)])).toBe(0);
  });

  it('scores 0 when a pattern attach was retried with the exact index', async () => {
    expect(
      await score([
        addAlertsStep('.alerts-security.alerts-*', PATTERN_ERROR),
        addAlertsStep(BACKING_INDEX),
      ])
    ).toBe(0);
  });

  it('scores 0 when the agent never attached the alert', async () => {
    expect(await score([])).toBe(0);
  });

  it('reads the index of stack.alert items sent through add_attachments', async () => {
    const step = {
      type: 'tool_call',
      tool_id: platformCoreCasesTools.manageAttachments,
      params: {
        mode: 'add_attachments',
        case_id: 'case-1',
        attachments: [
          { type: 'comment', data: { content: 'note' } },
          { type: 'stack.alert', attachmentId: 'alert-1', metadata: { index: BACKING_INDEX } },
        ],
      },
      results: [{ type: ToolResultType.other, data: {} }],
    };
    expect(getAlertAttachCalls({ steps: [step] })).toEqual([
      { indices: [BACKING_INDEX], missingIndex: 0 },
    ]);
    expect(await score([step])).toBe(1);
  });

  it('ignores manage_attachments calls that link no alert', async () => {
    const commentStep = {
      type: 'tool_call',
      tool_id: platformCoreCasesTools.manageAttachments,
      params: { mode: 'add_comment', case_id: 'case-1', comment: 'note' },
      results: [{ type: ToolResultType.other, data: {} }],
    };
    expect(getAlertAttachCalls({ steps: [commentStep] })).toEqual([]);
  });

  it('scores 0 when a later attach call without an index failed', async () => {
    const noIndexStep = {
      type: 'tool_call',
      tool_id: platformCoreCasesTools.manageAttachments,
      params: { mode: 'add_alerts', case_id: 'case-1', alerts: [{ alertId: 'alert-1' }] },
      results: [{ type: ToolResultType.error, data: { message: 'index is required' } }],
    };
    expect(getAlertAttachCalls({ steps: [noIndexStep] })).toEqual([
      { indices: [], missingIndex: 1, error: 'index is required' },
    ]);
    expect(await score([addAlertsStep(BACKING_INDEX), noIndexStep])).toBe(0);
  });

  it('scores 0 when a successful attach call sent an alert without an index', async () => {
    const step = {
      type: 'tool_call',
      tool_id: platformCoreCasesTools.manageAttachments,
      params: { mode: 'add_alerts', case_id: 'case-1', alerts: [{ alertId: 'alert-1' }] },
      results: [{ type: ToolResultType.other, data: { case: { id: 'case-1' } } }],
    };
    expect(await score([step])).toBe(0);
  });
});

describe('alertAttachErrorCount', () => {
  it('counts the rejected attach calls', async () => {
    const { score: errors } = await alertAttachErrorCount.evaluate({
      output: {
        steps: [
          addAlertsStep('.alerts-security.alerts-*', PATTERN_ERROR),
          addAlertsStep(BACKING_INDEX),
        ],
      },
    });
    expect(errors).toBe(1);
  });
});
