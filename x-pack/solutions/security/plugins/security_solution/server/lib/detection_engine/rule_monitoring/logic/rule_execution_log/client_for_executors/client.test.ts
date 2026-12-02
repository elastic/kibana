/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { ruleMonitoringServiceMock } from '@kbn/alerting-plugin/server/monitoring/rule_monitoring_service.mock';
import { publicRuleResultServiceMock } from '@kbn/alerting-plugin/server/monitoring/rule_result_service.mock';
import { LogLevelSetting } from '../../../../../../../common/api/detection_engine/rule_monitoring';
import type { IEventLogWriter } from '../event_log/event_log_writer';
import type { RuleExecutionContext } from './client_interface';
import { createRuleExecutionLogClientForExecutors } from './client';

const createEventLogWriterMock = (): jest.Mocked<IEventLogWriter> => ({
  logMessage: jest.fn(),
  logStatusChange: jest.fn(),
  logExecutionMetrics: jest.fn(),
});

const context: RuleExecutionContext = {
  executionId: 'execution-id',
  ruleId: 'rule-id',
  ruleUuid: 'rule-uuid',
  ruleName: 'Test rule',
  ruleRevision: 1,
  ruleType: 'siem.queryRule',
  spaceId: 'default',
};

const GAP_ERROR =
  '5 minutes (300000ms) were not queried between this rule execution and the last execution, so signals may have been missed. Consider increasing your look behind time or adding more Kibana instances';
const ESQL_ABORT_ERROR_WITH_PREFIX =
  'Error while performing ES|QL search: ES|QL search has been aborted due to cancelled execution';
const ESQL_ABORT_ERROR = 'ES|QL search has been aborted due to cancelled execution';
const SEARCH_ABORT_ERROR_FROM_SINGLE_SEARCH_AFTER =
  'Error searching events\nError: Error: Search has been aborted due to cancelled execution';
const SEARCH_ABORT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE =
  'cycle 0: Error extracting/processing events or creating alerts\nError: Error: Search has been aborted due to cancelled execution';
const REQUEST_TIMEOUT_ERROR_FROM_SINGLE_SEARCH_AFTER =
  'Error searching events\nError: TimeoutError: Request timed out';
const REQUEST_TIMEOUT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE =
  'cycle 0: Error extracting/processing events or creating alerts\nError: TimeoutError: Request timed out';
const REQUEST_TIMEOUT_ERROR_FROM_RULE_TYPE_WRAPPER = 'TimeoutError: Request timed out';

describe('createRuleExecutionLogClientForExecutors', () => {
  let ruleResultService: ReturnType<typeof publicRuleResultServiceMock.create>;

  const createClient = (contextOverrides: Partial<RuleExecutionContext> = {}) => {
    ruleResultService = publicRuleResultServiceMock.create();
    return createRuleExecutionLogClientForExecutors(
      { extendedLogging: { isEnabled: false, minLevel: LogLevelSetting.off } },
      createEventLogWriterMock(),
      loggingSystemMock.createLogger(),
      { ...context, ...contextOverrides },
      ruleMonitoringServiceMock.create(),
      ruleResultService
    );
  };

  describe('close', () => {
    it('reports a run as a user error when every error was flagged by the caller', async () => {
      const client = createClient();

      client.error(GAP_ERROR, { userError: true });
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(GAP_ERROR, true);
    });

    it('reports a run as a user error when every error is a recognized user error message', async () => {
      const client = createClient();

      client.error('index_not_found_exception: no such index [logs-*]');
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        'index_not_found_exception: no such index [logs-*]',
        true
      );
    });

    it('reports an ES|QL rule run cancelled by the rule timeout as a user error', async () => {
      const client = createClient();

      // What an ES|QL rule logs when Task Manager cancels the run while the ES|QL request is open:
      // the gap error from the rule type wrapper, the error logged by performEsqlRequest, and the
      // error returned by the executor and logged again by the rule type wrapper.
      client.error(GAP_ERROR, { userError: true });
      client.error(ESQL_ABORT_ERROR_WITH_PREFIX);
      client.error(ESQL_ABORT_ERROR);
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        [GAP_ERROR, ESQL_ABORT_ERROR_WITH_PREFIX, ESQL_ABORT_ERROR].join(', '),
        true
      );
    });

    it('reports a custom query rule run cancelled by the rule timeout as a user error', async () => {
      const client = createClient();

      // What a custom query rule logs for an aborted search: singleSearchAfter logs the exception,
      // then searchAfterAndBulkCreate logs it again with its own prefix.
      client.error(SEARCH_ABORT_ERROR_FROM_SINGLE_SEARCH_AFTER);
      client.error(SEARCH_ABORT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE);
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        [
          SEARCH_ABORT_ERROR_FROM_SINGLE_SEARCH_AFTER,
          SEARCH_ABORT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE,
        ].join(', '),
        true
      );
    });

    it('does not report a run as a user error when it also contains an unrecognized error', async () => {
      const client = createClient();

      client.error(GAP_ERROR, { userError: true });
      client.error(ESQL_ABORT_ERROR_WITH_PREFIX);
      client.error(ESQL_ABORT_ERROR);
      client.error('Fatal server error');
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        [GAP_ERROR, ESQL_ABORT_ERROR_WITH_PREFIX, ESQL_ABORT_ERROR, 'Fatal server error'].join(
          ', '
        ),
        false
      );
    });

    it('reports an ES|QL rule run whose search hit the ES client request timeout as a user error', async () => {
      const client = createClient();

      // performEsqlRequest logs the TimeoutError with its prefix, then the rule type wrapper logs
      // the bare message returned by the executor.
      client.error('Error while performing ES|QL search: Request timed out');
      client.error('Request timed out');
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        'Error while performing ES|QL search: Request timed out, Request timed out',
        true
      );
    });

    it('reports a custom query rule run whose search hit the ES client request timeout as a user error', async () => {
      const client = createClient();

      // The complete buffer for a custom query rule whose search outlived the rule timeout:
      // singleSearchAfter logs the exception, searchAfterAndBulkCreate logs it again with its cycle
      // prefix, then the rule type wrapper logs the message returned by the executor.
      client.error(REQUEST_TIMEOUT_ERROR_FROM_SINGLE_SEARCH_AFTER);
      client.error(REQUEST_TIMEOUT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE);
      client.error(REQUEST_TIMEOUT_ERROR_FROM_RULE_TYPE_WRAPPER);
      await client.close();

      expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
        [
          REQUEST_TIMEOUT_ERROR_FROM_SINGLE_SEARCH_AFTER,
          REQUEST_TIMEOUT_ERROR_FROM_SEARCH_AFTER_BULK_CREATE,
          REQUEST_TIMEOUT_ERROR_FROM_RULE_TYPE_WRAPPER,
        ].join(', '),
        true
      );
    });

    it('does not report an error to the rule result service when the run succeeded', async () => {
      const client = createClient();

      client.warn('Some warning');
      await client.close();

      expect(ruleResultService.addLastRunError).not.toHaveBeenCalled();
      expect(ruleResultService.addLastRunWarning).toHaveBeenCalledWith('Some warning');
    });

    describe('authentication failures', () => {
      // What the Elasticsearch client puts in the message of a 401 response: the exception type,
      // then each root cause as `<type>: <reason>`.
      const AUTHENTICATION_FAILURE =
        'security_exception\n\tRoot causes:\n\t\tsecurity_exception: unable to authenticate with provided credentials and anonymous access is not allowed for this request';
      const AUTHENTICATION_FAILURE_FROM_ESQL_REQUEST = `Error while performing ES|QL search: ${AUTHENTICATION_FAILURE}`;

      it('reports a run that failed to authenticate as a user error when the API key was created by the user', async () => {
        const client = createClient({ apiKeyCreatedByUser: true });

        client.error(AUTHENTICATION_FAILURE);
        await client.close();

        expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
          AUTHENTICATION_FAILURE,
          true
        );
      });

      it('does not report a run that failed to authenticate as a user error when the API key was created by Kibana', async () => {
        const client = createClient({ apiKeyCreatedByUser: false });

        client.error(AUTHENTICATION_FAILURE);
        await client.close();

        expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
          AUTHENTICATION_FAILURE,
          false
        );
      });

      it('does not report a run that failed to authenticate as a user error when the API key owner is unknown', async () => {
        const client = createClient();

        client.error(AUTHENTICATION_FAILURE);
        await client.close();

        expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
          AUTHENTICATION_FAILURE,
          false
        );
      });

      it('classifies the entry performEsqlRequest logs before the executor classifies the error', async () => {
        const client = createClient({ apiKeyCreatedByUser: true });

        // performEsqlRequest logs the message with its prefix and no classification, then the rule
        // type wrapper logs the message returned by the executor with the executor's classification.
        client.error(AUTHENTICATION_FAILURE_FROM_ESQL_REQUEST);
        client.error(AUTHENTICATION_FAILURE, { userError: true });
        await client.close();

        expect(ruleResultService.addLastRunError).toHaveBeenCalledWith(
          [AUTHENTICATION_FAILURE_FROM_ESQL_REQUEST, AUTHENTICATION_FAILURE].join(', '),
          true
        );
      });
    });
  });
});
