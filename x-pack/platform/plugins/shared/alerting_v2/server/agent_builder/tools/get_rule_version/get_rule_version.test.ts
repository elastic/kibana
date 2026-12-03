/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { ToolType } from '@kbn/agent-builder-common';
import { ALERTING_TOOL_IDS } from '@kbn/alerting-v2-constants';
import type { RuleAttachmentData } from '@kbn/alerting-v2-schemas';
import { createLoggerService } from '../../../lib/services/logger_service/logger_service.mock';
import { ALERTING_LOG_CODES } from '../../../lib/errors/error_codes';
import type { PrivilegeChecker } from '../../../lib/services/privilege_checker/privilege_checker';
import { getRuleVersionTool } from './get_rule_version';

const rule: RuleAttachmentData = {
  id: 'rule-1',
  enabled: true,
  kind: 'alert',
  metadata: { name: 'High CPU', description: 'CPU breach detection', tags: ['ops'] },
  time_field: '@timestamp',
  schedule: { every: '5m', lookback: '15m' },
  query: { base: 'FROM metrics-* | STATS avg_cpu = AVG(cpu) BY host.name' },
  recovery: { strategy: 'no_breach' },
  no_data: { strategy: 'ignore' },
  created_at: '2026-04-01T00:00:00.000Z',
  updated_at: '2026-04-10T00:00:00.000Z',
};

describe('getRuleVersionTool', () => {
  let loggerService: ReturnType<typeof createLoggerService>['loggerService'];
  let mockLogger: ReturnType<typeof createLoggerService>['mockLogger'];
  let getRuleVersion: jest.Mock;

  const createTool = (canReadResult: boolean = true) =>
    getRuleVersionTool({
      logger: loggerService,
      getRuleChangesHistoryClient: () => ({ getRuleVersion }),
      getPrivilegeChecker: () =>
        ({
          canRead: jest.fn().mockResolvedValue(canReadResult),
          canWrite: jest.fn().mockResolvedValue(true),
        }) as unknown as PrivilegeChecker,
    });

  type HandlerResult = Awaited<ReturnType<ReturnType<typeof createTool>['handler']>>;
  const firstResult = (result: HandlerResult) =>
    'results' in result ? result.results[0] : undefined;

  const run = (tool = createTool()) =>
    tool.handler({ ruleId: 'rule-1', version: 3 }, agentBuilderMocks.tools.createHandlerContext());

  beforeEach(() => {
    ({ loggerService, mockLogger } = createLoggerService());
    getRuleVersion = jest.fn().mockResolvedValue({ ruleId: 'rule-1', snapshot: rule });
  });

  it('is a builtin tool with the registered id', () => {
    const tool = createTool();
    expect(tool.id).toBe(ALERTING_TOOL_IDS.getRuleVersion);
    expect(tool.type).toBe(ToolType.builtin);
    expect(tool.schema.safeParse({ ruleId: 'rule-1', version: 0 }).success).toBe(false);
    expect(tool.schema.safeParse({ ruleId: 'rule-1', version: 1.5 }).success).toBe(false);
  });

  it('returns the rule as it was at that version', async () => {
    const result = await run();

    expect(getRuleVersion).toHaveBeenCalledWith({ ruleId: 'rule-1', version: 3 });
    expect(firstResult(result)).toEqual({
      type: ToolResultType.other,
      data: { version: 3, rule: expect.objectContaining({ id: 'rule-1' }) },
    });
  });

  it('does not read the history without the rules read privilege', async () => {
    const result = await run(createTool(false));

    expect(firstResult(result)?.type).toBe(ToolResultType.error);
    expect(getRuleVersion).not.toHaveBeenCalled();
  });

  it('returns an error without logging when the version is not in the history', async () => {
    getRuleVersion.mockRejectedValueOnce(Boom.notFound('missing'));

    const result = await run();

    expect(firstResult(result)).toEqual({
      type: ToolResultType.error,
      data: { message: 'Version 3 of rule "rule-1" was not found in the change history.' },
    });
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it('returns an error when the stored snapshot cannot be read', async () => {
    getRuleVersion.mockResolvedValueOnce({ ruleId: 'rule-1', snapshot: { id: 'rule-1' } });

    const result = await run();

    expect(firstResult(result)).toEqual({
      type: ToolResultType.error,
      data: { message: 'Version 3 of rule "rule-1" is stored in a format that cannot be read.' },
    });
  });

  it('returns an error and logs a warning on an unexpected failure', async () => {
    getRuleVersion.mockRejectedValueOnce(new Error('boom'));

    const result = await run();

    expect(firstResult(result)).toEqual({
      type: ToolResultType.error,
      data: { message: 'Failed to read version 3 of rule "rule-1": boom' },
    });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Failed to read rule version',
      expect.objectContaining({
        labels: {
          rule_id: 'rule-1',
          space_id: 'default',
          code: ALERTING_LOG_CODES.AGENT_BUILDER_GET_RULE_VERSION_FAILED,
        },
      })
    );
  });
});
