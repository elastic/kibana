/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import dateMath from '@kbn/datemath';
import moment from 'moment';
import { CasesConnectorExecutor } from './cases_connector_executor';
import {
  CASE_EXTENDED_FIELDS,
  CASE_RULES_SAVED_OBJECT,
  MAX_OPEN_CASES_DEFAULT_MAXIMUM,
  MAX_ALERTS_PER_CASE,
  MAX_LENGTH_PER_TAG,
  MAX_TAGS_PER_CASE,
  MAX_TITLE_LENGTH,
  MAX_SUFFIX_LENGTH,
  SECURITY_SOLUTION_OWNER,
  OBSERVABILITY_OWNER,
} from '../../../common/constants';
import { CasesOracleService } from './cases_oracle_service';
import { CasesService } from './cases_service';
import { createCasesClientMock } from '../../client/mocks';
import { CaseStatuses } from '@kbn/cases-components';
import { CaseError } from '../../common/error';
import {
  alerts,
  cases,
  createdOracleRecord,
  groupedAlertsWithOracleKey,
  groupedAlerts,
  groupingBy,
  oracleRecords,
  rule,
  owner,
  timeWindow,
  reopenClosedCases,
  updatedCounterOracleRecord,
  alertsNested,
  alertsWithNoGrouping,
} from './index.mock';
import {
  expectCasesToHaveTheCorrectAlertsAttachedWithGrouping,
  expectCasesToHaveTheCorrectAlertsAttachedWithGroupingAndIncreasedCounter,
  expectCasesToHaveTheCorrectAlertsAttachedWithPredefinedGrouping,
} from './test_helpers';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { Logger } from '@kbn/core/server';
import { actionsClientMock } from '@kbn/actions-plugin/server/actions_client/actions_client.mock';
import type { CasesConnectorRunParams } from './types';
import type { ExtractObservablesSource } from '../../common/types/case';
import { INITIAL_ORACLE_RECORD_COUNTER } from './constants';
import { CaseSeverity, ConnectorTypes, CustomFieldTypes } from '../../../common/types/domain';

jest.mock('./cases_oracle_service');
jest.mock('./cases_service');
jest.mock('@kbn/datemath');

const CasesOracleServiceMock = CasesOracleService as jest.Mock<CasesOracleService>;
const CasesServiceMock = CasesService as jest.Mock<CasesService>;
const dateMathMock = dateMath as jest.Mocked<typeof dateMath>;

describe('CasesConnectorExecutor', () => {
  const mockGetRecordId = jest.fn();
  const mockBulkGetRecords = jest.fn();
  const mockBulkCreateRecords = jest.fn();
  const mockBulkUpdateRecord = jest.fn();
  const mockGetCaseId = jest.fn();

  const getCasesClient = jest.fn();
  const casesClientMock = createCasesClientMock();
  const mockLogger = loggingSystemMock.create().get() as jest.Mocked<Logger>;
  const actionsClient = actionsClientMock.create();

  let connectorExecutor: CasesConnectorExecutor;
  let oracleIdCounter = 0;
  let caseIdCounter = 0;

  const resetCounters = () => {
    oracleIdCounter = 0;
    caseIdCounter = 0;
  };

  const params: CasesConnectorRunParams = {
    alerts,
    autoPushCase: null,
    groupedAlerts: null,
    groupingBy,
    owner,
    rule,
    timeWindow,
    source: 'rule',
    reopenClosedCases,
    maximumCasesToOpen: 5,
    templateId: null,
    templateVersion: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resetCounters();

    // @ts-expect-error: other properties are not required
    CasesOracleServiceMock.mockImplementation(() => {
      return {
        getRecordId: mockGetRecordId.mockImplementation(
          () => `so-oracle-record-${oracleIdCounter++}`
        ),
        bulkGetRecords: mockBulkGetRecords.mockResolvedValue(oracleRecords),
        bulkCreateRecord: mockBulkCreateRecords.mockResolvedValue([createdOracleRecord]),
        bulkUpdateRecord: mockBulkUpdateRecord.mockResolvedValue([]),
      };
    });

    // @ts-expect-error: other properties are not required
    CasesServiceMock.mockImplementation(() => {
      return {
        getCaseId: mockGetCaseId.mockImplementation(() => `mock-id-${++caseIdCounter}`),
      };
    });

    casesClientMock.cases.bulkGet.mockResolvedValue({ cases, errors: [] });
    casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [] });
    casesClientMock.cases.bulkUpdate.mockResolvedValue([]);
    casesClientMock.attachments.bulkCreate.mockResolvedValue([]);
    casesClientMock.configure.get = jest.fn().mockResolvedValue([]);
    casesClientMock.fieldDefinitions.getFieldDefinitions.mockResolvedValue({
      fieldDefinitions: [],
      total: 0,
    });
    casesClientMock.templates.getAllTemplates.mockResolvedValue({
      templates: [],
      page: 1,
      perPage: 10000,
      total: 0,
    });

    getCasesClient.mockReturnValue(casesClientMock);
    actionsClient.get.mockRejectedValue(new Error('not found'));

    connectorExecutor = new CasesConnectorExecutor({
      logger: mockLogger,
      casesOracleService: new CasesOracleServiceMock(),
      casesService: new CasesServiceMock(),
      casesClient: casesClientMock,
      actionsClient,
      spaceId: 'default',
      isTemplatesEnabled: true,
    });

    dateMathMock.parse.mockImplementation(() => moment('2023-10-09T10:23:42.769Z'));
  });

  describe('With grouping', () => {
    describe('run', () => {
      describe('Initial state', () => {
        beforeEach(() => {
          mockBulkGetRecords.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[0].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
            {
              id: groupedAlertsWithOracleKey[1].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
          ]);

          mockBulkCreateRecords.mockResolvedValue([
            oracleRecords[0],
            oracleRecords[1],
            createdOracleRecord,
          ]);

          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-2',
              },
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-3',
              },
            ],
          });

          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases });
        });

        it('attach the alerts correctly when the rule runs for the first time', async () => {
          await connectorExecutor.execute(params);

          expect(mockBulkGetRecords).toHaveBeenCalledTimes(1);
          expect(mockBulkGetRecords).toHaveBeenCalledWith([
            groupedAlertsWithOracleKey[0].oracleKey,
            groupedAlertsWithOracleKey[1].oracleKey,
            groupedAlertsWithOracleKey[2].oracleKey,
          ]);

          expect(mockBulkCreateRecords).toHaveBeenCalledTimes(1);
          expect(mockBulkCreateRecords).toHaveBeenCalledWith([
            {
              recordId: groupedAlertsWithOracleKey[0].oracleKey,
              payload: {
                grouping: groupedAlertsWithOracleKey[0].grouping,
                rules: [
                  {
                    id: 'rule-test-id',
                  },
                ],
              },
            },
            {
              recordId: groupedAlertsWithOracleKey[1].oracleKey,
              payload: {
                grouping: groupedAlertsWithOracleKey[1].grouping,
                rules: [
                  {
                    id: 'rule-test-id',
                  },
                ],
              },
            },
            {
              recordId: groupedAlertsWithOracleKey[2].oracleKey,
              payload: {
                grouping: groupedAlertsWithOracleKey[2].grouping,
                rules: [
                  {
                    id: 'rule-test-id',
                  },
                ],
              },
            },
          ]);

          expect(casesClientMock.cases.bulkGet).toHaveBeenCalledTimes(1);
          expect(casesClientMock.cases.bulkGet).toHaveBeenCalledWith({
            ids: ['mock-id-1', 'mock-id-2', 'mock-id-3'],
          });

          expect(casesClientMock.cases.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.cases.bulkCreate.mock.calls).toMatchInlineSnapshot(`
            Array [
              Array [
                Object {
                  "cases": Array [
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: A\` and \`dest.ip: 0.0.0.1\`.",
                      "id": "mock-id-1",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "host.name",
                        "host.name:A",
                        "dest.ip",
                        "dest.ip:0.0.0.1",
                        "rule",
                        "test",
                      ],
                      "title": "Test rule - Grouping by A & 0.0.0.1 (Auto-created)",
                    },
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: B\` and \`dest.ip: 0.0.0.1\`.",
                      "id": "mock-id-2",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "host.name",
                        "host.name:B",
                        "dest.ip",
                        "dest.ip:0.0.0.1",
                        "rule",
                        "test",
                      ],
                      "title": "Test rule - Grouping by B & 0.0.0.1 (Auto-created)",
                    },
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: B\` and \`dest.ip: 0.0.0.3\`.",
                      "id": "mock-id-3",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "host.name",
                        "host.name:B",
                        "dest.ip",
                        "dest.ip:0.0.0.3",
                        "rule",
                        "test",
                      ],
                      "title": "Test rule - Grouping by B & 0.0.0.3 (Auto-created)",
                    },
                  ],
                },
                Object {
                  "extractObservablesSourceByCaseId": Map {
                    "mock-id-1" => "space_default",
                    "mock-id-2" => "space_default",
                    "mock-id-3" => "space_default",
                  },
                  "relaxRequiredFields": true,
                },
              ],
            ]
          `);

          expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
        });
      });

      describe('Oracle records', () => {
        it('generates the oracle keys correctly with grouping by one field', async () => {
          await connectorExecutor.execute({
            ...params,
            groupingBy: ['host.name'],
          });

          expect(mockGetRecordId).toHaveBeenCalledTimes(2);

          expect(mockGetRecordId).toHaveBeenNthCalledWith(1, {
            ruleId: rule.id,
            grouping: { 'host.name': 'A' },
            owner,
            spaceId: 'default',
          });

          expect(mockGetRecordId).toHaveBeenNthCalledWith(2, {
            ruleId: rule.id,
            grouping: { 'host.name': 'B' },
            owner,
            spaceId: 'default',
          });
        });

        it('generates the oracle keys correct with grouping by multiple fields', async () => {
          await connectorExecutor.execute(params);

          expect(mockGetRecordId).toHaveBeenCalledTimes(3);

          for (const [index, { grouping }] of groupedAlertsWithOracleKey.entries()) {
            expect(mockGetRecordId).toHaveBeenNthCalledWith(index + 1, {
              ruleId: rule.id,
              grouping,
              owner,
              spaceId: 'default',
            });
          }
        });

        it('gets the oracle records correctly', async () => {
          await connectorExecutor.execute(params);

          expect(mockBulkGetRecords).toHaveBeenCalledWith([
            groupedAlertsWithOracleKey[0].oracleKey,
            groupedAlertsWithOracleKey[1].oracleKey,
            groupedAlertsWithOracleKey[2].oracleKey,
          ]);
        });

        it('created the non found oracle records correctly', async () => {
          await connectorExecutor.execute(params);

          expect(mockBulkCreateRecords).toHaveBeenCalledWith([
            {
              recordId: groupedAlertsWithOracleKey[2].oracleKey,
              payload: {
                grouping: groupedAlertsWithOracleKey[2].grouping,
                rules: [
                  {
                    id: 'rule-test-id',
                  },
                ],
              },
            },
          ]);
        });

        it('does not create oracle records if there are no 404 errors', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);

          await connectorExecutor.execute(params);

          expect(mockBulkCreateRecords).not.toHaveBeenCalled();
        });

        it('run correctly with all records: valid, counter increased, counter did not increased, created', async () => {
          dateMathMock.parse.mockImplementation(() => moment('2023-10-11T10:23:42.769Z'));
          mockBulkCreateRecords.mockResolvedValue([createdOracleRecord]);

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

          await connectorExecutor.execute(params);

          // 1. Get all records
          expect(mockBulkGetRecords).toHaveBeenCalledWith([
            groupedAlertsWithOracleKey[0].oracleKey,
            groupedAlertsWithOracleKey[1].oracleKey,
            groupedAlertsWithOracleKey[2].oracleKey,
          ]);

          // 2. Create the non found records
          expect(mockBulkCreateRecords).toHaveBeenCalledWith([
            {
              recordId: groupedAlertsWithOracleKey[2].oracleKey,
              payload: {
                grouping: groupedAlertsWithOracleKey[2].grouping,
                rules: [
                  {
                    id: 'rule-test-id',
                  },
                ],
              },
            },
          ]);

          // 3. Update the counter for the records where the time window has passed
          expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
            { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
          ]);
        });
      });

      describe('Time window', () => {
        it('does not increase the counter if the time window has not passed', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          await connectorExecutor.execute(params);

          expect(mockBulkUpdateRecord).not.toHaveBeenCalled();
        });

        it('updates the counter correctly if the time window has passed', async () => {
          dateMathMock.parse.mockImplementation(() => moment('2023-11-10T10:23:42.769Z'));
          await connectorExecutor.execute(params);

          expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
            { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
            { payload: { counter: 2 }, recordId: 'so-oracle-record-1', version: 'so-version-1' },
          ]);
        });
      });

      describe('Cases', () => {
        it('generates the case ids correctly', async () => {
          await connectorExecutor.execute(params);

          expect(mockGetCaseId).toHaveBeenCalledTimes(3);

          for (const [index, { grouping }] of groupedAlertsWithOracleKey.entries()) {
            expect(mockGetCaseId).toHaveBeenNthCalledWith(index + 1, {
              ruleId: rule.id,
              grouping,
              owner,
              spaceId: 'default',
              counter: 1,
            });
          }
        });

        it('generates the case ids correctly when the time window has passed', async () => {
          dateMathMock.parse.mockImplementation(() => moment('2023-10-11T10:23:42.769Z'));

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

          await connectorExecutor.execute(params);

          expect(mockGetCaseId).toHaveBeenCalledTimes(3);

          /**
           * Oracle record index: 0
           * Should update the counter
           */
          expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
            counter: 2,
            grouping: { 'dest.ip': '0.0.0.1', 'host.name': 'A' },
            owner: 'cases',
            ruleId: 'rule-test-id',
            spaceId: 'default',
          });

          /**
           * Oracle record index: 1
           * Should not update the counter
           */
          expect(mockGetCaseId).toHaveBeenNthCalledWith(2, {
            counter: 1,
            grouping: { 'dest.ip': '0.0.0.1', 'host.name': 'B' },
            owner: 'cases',
            ruleId: 'rule-test-id',
            spaceId: 'default',
          });

          /**
           * Oracle record index: 3
           * Not found. Created.
           */
          expect(mockGetCaseId).toHaveBeenNthCalledWith(3, {
            counter: 1,
            grouping: { 'dest.ip': '0.0.0.3', 'host.name': 'B' },
            owner: 'cases',
            ruleId: 'rule-test-id',
            spaceId: 'default',
          });
        });

        it('gets the cases correctly', async () => {
          await connectorExecutor.execute(params);

          expect(casesClientMock.cases.bulkGet).toHaveBeenCalledWith({
            ids: ['mock-id-1', 'mock-id-2', 'mock-id-3'],
          });
        });

        it('creates non existing cases correctly', async () => {
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[2]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [cases[0], cases[1]],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-3',
              },
            ],
          });

          await connectorExecutor.execute(params);

          expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
            Object {
              "cases": Array [
                Object {
                  "connector": Object {
                    "fields": null,
                    "id": "none",
                    "name": "none",
                    "type": ".none",
                  },
                  "customFields": Array [],
                  "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: B\` and \`dest.ip: 0.0.0.3\`.",
                  "id": "mock-id-3",
                  "owner": "cases",
                  "settings": Object {
                    "extractObservables": false,
                    "syncAlerts": false,
                  },
                  "tags": Array [
                    "auto-generated",
                    "rule:rule-test-id",
                    "host.name",
                    "host.name:B",
                    "dest.ip",
                    "dest.ip:0.0.0.3",
                    "rule",
                    "test",
                  ],
                  "title": "Test rule - Grouping by B & 0.0.0.3 (Auto-created)",
                },
              ],
            }
          `);
        });

        it('does not add the rule URL to the description if the ruleUrl is null', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            rule: { ...params.rule, ruleUrl: null },
          });

          const description =
            casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].description;

          expect(description).toMatchInlineSnapshot(
            `"This case was created by the rule Test rule. The assigned alerts are grouped by \`host.name: A\` and \`dest.ip: 0.0.0.1\`."`
          );
        });

        it('converts grouping values in the description correctly', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            alerts: [
              {
                _id: 'test-id',
                _index: 'test-index',
                foo: ['bar', 1, true, {}],
                bar: { foo: 'test' },
                baz: 'my value',
              },
            ],
            groupingBy: ['foo', 'bar', 'baz'],
          });

          const description =
            casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].description;

          expect(description).toMatchInlineSnapshot(
            `"This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`foo: [\\"bar\\",1,true,{}]\` and \`bar.foo: test\` and \`baz: my value\`."`
          );
        });

        it(`adds the counter correctly if it is bigger than ${INITIAL_ORACLE_RECORD_COUNTER}`, async () => {
          mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({ ...params, groupingBy: [] });
          const title = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].title;

          expect(title).toMatchInlineSnapshot(`"Test rule (2) (Auto-created)"`);
        });

        it(`trims the title correctly if the rule title including the suffix is bigger than ${MAX_TITLE_LENGTH}`, async () => {
          mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            groupingBy: [],
            rule: { ...params.rule, name: 'a'.repeat(MAX_TITLE_LENGTH) },
          });

          const title = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].title;
          expect(title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
          expect(title).toMatchInlineSnapshot(
            `"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa... (2) (Auto-created)"`
          );
        });

        it(`trims the grouping description correctly if the cases title is bigger than ${MAX_TITLE_LENGTH}`, async () => {
          mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          const ruleName = 'a'.repeat(120);

          await connectorExecutor.execute({
            ...params,
            rule: { ...params.rule, name: ruleName },
            groupingBy: ['rule.name'],
          });

          const title = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].title;

          const index = title.indexOf(' - Grouping by');
          const suffix = title.slice(index);

          expect(title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
          expect(suffix.length).toBeLessThanOrEqual(MAX_SUFFIX_LENGTH);
        });

        it(`does not trim the title if it is shorter than ${MAX_TITLE_LENGTH}`, async () => {
          mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          const ruleName = 'a'.repeat(15);
          await connectorExecutor.execute({
            ...params,
            rule: { ...params.rule, name: ruleName },
            groupingBy: ['rule.name'],
          });

          const title = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].title;

          expect(title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
          expect(title).not.toContain('...');
        });

        it(`trims tags that are bigger than ${MAX_LENGTH_PER_TAG} characters`, async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            rule: { ...params.rule, tags: ['a'.repeat(MAX_LENGTH_PER_TAG * 2)] },
          });

          const tags = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].tags;

          expect(tags).toEqual([
            'auto-generated',
            'rule:rule-test-id',
            'host.name',
            'host.name:A',
            'dest.ip',
            'dest.ip:0.0.0.1',
            'a'.repeat(MAX_LENGTH_PER_TAG),
          ]);
        });

        it(`create cases with up to ${MAX_TAGS_PER_CASE} tags`, async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            rule: { ...params.rule, tags: Array(MAX_TAGS_PER_CASE * 2).fill('foo') },
          });

          const tags = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].tags;
          const systemTags = [
            'auto-generated',
            'rule:rule-test-id',
            'host.name',
            'host.name:A',
            'dest.ip',
            'dest.ip:0.0.0.1',
          ];

          expect(tags).toEqual([
            'auto-generated',
            'rule:rule-test-id',
            'host.name',
            'host.name:A',
            'dest.ip',
            'dest.ip:0.0.0.1',
            ...Array(MAX_TAGS_PER_CASE - systemTags.length).fill('foo'),
          ]);
        });

        it('converts grouping values in tags correctly', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...params,
            alerts: [
              {
                _id: 'test-id',
                _index: 'test-index',
                foo: ['bar', 1, true, {}],
                bar: { foo: 'test' },
                baz: 'my value',
              },
            ],
            groupingBy: ['foo', 'bar', 'baz'],
          });

          const tags = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].tags;

          expect(tags).toEqual([
            'auto-generated',
            'rule:rule-test-id',
            'foo',
            'foo:["bar",1,true,{}]',
            'bar.foo',
            'bar.foo:test',
            'baz',
            'baz:my value',
            'rule',
            'test',
          ]);
        });

        it('does not reopen closed cases if reopenClosedCases=false', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          await connectorExecutor.execute({
            ...params,
            reopenClosedCases: false,
          });

          expect(casesClientMock.cases.bulkUpdate).not.toHaveBeenCalled();
        });

        it('reopen closed cases if reopenClosedCases=true', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
            errors: [],
          });

          await connectorExecutor.execute({
            ...params,
            reopenClosedCases: true,
          });

          expect(casesClientMock.cases.bulkUpdate).toHaveBeenCalledWith({
            cases: [{ id: cases[0].id, status: 'open', version: cases[0].version }],
          });
        });

        it('creates new cases if reopenClosedCases=false and there are closed cases', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
            errors: [],
          });

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

          await connectorExecutor.execute({
            ...params,
            reopenClosedCases: false,
          });

          expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
            { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
          ]);

          expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
            Object {
              "cases": Array [
                Object {
                  "connector": Object {
                    "fields": null,
                    "id": "none",
                    "name": "none",
                    "type": ".none",
                  },
                  "customFields": Array [],
                  "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: A\` and \`dest.ip: 0.0.0.1\`.",
                  "id": "mock-id-4",
                  "owner": "cases",
                  "settings": Object {
                    "extractObservables": false,
                    "syncAlerts": false,
                  },
                  "tags": Array [
                    "auto-generated",
                    "rule:rule-test-id",
                    "host.name",
                    "host.name:A",
                    "dest.ip",
                    "dest.ip:0.0.0.1",
                    "rule",
                    "test",
                  ],
                  "title": "Test rule - Grouping by A & 0.0.0.1 (Auto-created)",
                },
              ],
            }
          `);
        });

        describe('Templates', () => {
          const mockOwner = params.owner;
          const mockConfiguration = [
            {
              owner: mockOwner,
              customFields: [
                {
                  key: 'first_key',
                  type: CustomFieldTypes.TEXT,
                  label: 'text 1',
                  required: true,
                  defaultValue: 'default value',
                },
                {
                  key: 'second_key',
                  type: CustomFieldTypes.TOGGLE,
                  label: 'toggle 2',
                  required: false,
                },
                {
                  key: 'third_key',
                  type: CustomFieldTypes.TEXT,
                  label: 'text 3',
                  required: true,
                },
                {
                  key: 'fourth_key',
                  type: CustomFieldTypes.TOGGLE,
                  label: 'toggle 4',
                  required: false,
                  defaultValue: true,
                },
              ],
              templates: [
                {
                  key: 'test_template_5',
                  name: 'Fifth test template',
                  description: 'This is a fifth test template',
                  tags: ['foo', 'bar'],
                  caseFields: {
                    title: 'Case with sample template 5',
                    description: 'case desc',
                    severity: CaseSeverity.HIGH,
                    category: 'my category',
                    tags: ['sample-4'],
                    assignees: [{ uid: 'u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0' }],
                    customFields: [
                      {
                        key: 'first_key',
                        type: CustomFieldTypes.TEXT,
                        value: 'this is a text field value',
                      },
                      {
                        key: 'second_key',
                        type: CustomFieldTypes.TOGGLE,
                        value: true,
                      },
                      {
                        key: 'third_key',
                        type: CustomFieldTypes.TEXT,
                        value: null,
                      },
                      {
                        key: 'fourth_key',
                        type: CustomFieldTypes.TOGGLE,
                        value: null,
                      },
                    ],
                    settings: { syncAlerts: true },
                    connector: {
                      id: 'jira-1',
                      name: 'Jira',
                      type: ConnectorTypes.jira,
                      fields: { issueType: 'Task', priority: 'Low', parent: null },
                    },
                  },
                },
              ],
            },
          ];

          it('creates new case with template', async () => {
            casesClientMock.configure.get = jest.fn().mockResolvedValue(mockConfiguration);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
              errors: [],
            });

            mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

            await connectorExecutor.execute({
              ...params,
              templateId: 'test_template_5',
              reopenClosedCases: false,
            });

            expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
              { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
            ]);

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
              Object {
                "cases": Array [
                  Object {
                    "assignees": Array [
                      Object {
                        "uid": "u_J41Oh6L9ki-Vo2tOogS8WRTENzhHurGtRc87NgEAlkc_0",
                      },
                    ],
                    "category": "my category",
                    "connector": Object {
                      "fields": Object {
                        "issueType": "Task",
                        "parent": null,
                        "priority": "Low",
                      },
                      "id": "jira-1",
                      "name": "Jira",
                      "type": ".jira",
                    },
                    "customFields": Array [
                      Object {
                        "key": "first_key",
                        "type": "text",
                        "value": "this is a text field value",
                      },
                      Object {
                        "key": "second_key",
                        "type": "toggle",
                        "value": true,
                      },
                      Object {
                        "key": "third_key",
                        "type": "text",
                        "value": "N/A",
                      },
                      Object {
                        "key": "fourth_key",
                        "type": "toggle",
                        "value": null,
                      },
                    ],
                    "description": "case desc",
                    "id": "mock-id-4",
                    "owner": "cases",
                    "settings": Object {
                      "syncAlerts": true,
                    },
                    "severity": "high",
                    "tags": Array [
                      "auto-generated",
                      "rule:rule-test-id",
                      "host.name",
                      "host.name:A",
                      "dest.ip",
                      "dest.ip:0.0.0.1",
                      "rule",
                      "test",
                      "sample-4",
                    ],
                    "title": "Case with sample template 5",
                  },
                ],
              }
            `);
          });

          it('creates a case with default values when template has required fields empty', async () => {
            const newConfiguration = [
              {
                ...mockConfiguration[0],
                customFields: [
                  {
                    ...mockConfiguration[0].customFields[0],
                    defaultValue: null,
                  },
                ],
                templates: [
                  {
                    key: 'test_template_5',
                    name: 'Fifth test template',
                    description: 'This is a fifth test template',
                    tags: ['foo', 'bar'],
                    caseFields: null,
                  },
                ],
              },
            ];

            casesClientMock.configure.get = jest.fn().mockResolvedValue(newConfiguration);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
              errors: [],
            });

            mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

            await connectorExecutor.execute({
              ...params,
              templateId: 'test_template_5',
              reopenClosedCases: false,
            });

            expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
              { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
            ]);

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
              Object {
                "cases": Array [
                  Object {
                    "connector": Object {
                      "fields": null,
                      "id": "none",
                      "name": "none",
                      "type": ".none",
                    },
                    "customFields": Array [
                      Object {
                        "key": "first_key",
                        "type": "text",
                        "value": "N/A",
                      },
                    ],
                    "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: A\` and \`dest.ip: 0.0.0.1\`.",
                    "id": "mock-id-4",
                    "owner": "cases",
                    "settings": Object {
                      "extractObservables": false,
                      "syncAlerts": false,
                    },
                    "tags": Array [
                      "auto-generated",
                      "rule:rule-test-id",
                      "host.name",
                      "host.name:A",
                      "dest.ip",
                      "dest.ip:0.0.0.1",
                      "rule",
                      "test",
                    ],
                    "title": "Test rule - Grouping by A & 0.0.0.1 (Auto-created)",
                  },
                ],
              }
            `);
          });
        });

        describe('Templates v2', () => {
          const v2TemplateSO = {
            id: 'tmpl-v2-id',
            type: 'cases-templates',
            references: [],
            attributes: {
              templateId: 'tmpl-v2-id',
              name: 'V2 Template',
              owner: 'cases',
              definition: `
name: "V2 Template"
description: "Created from v2 template"
tags:
  - v2-tag
severity: medium
category: "Phishing"
fields: []
`,
              templateVersion: 1,
              deletedAt: null,
              isEnabled: true,
              isLatest: true,
            },
          };

          beforeEach(() => {
            casesClientMock.templates.getTemplate = jest.fn().mockResolvedValue(v2TemplateSO);
          });

          it('creates a new case using v2 template fields when templateVersion is set', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase.description).toBe('Created from v2 template');
            expect(createdCase.tags).toContain('v2-tag');
            expect(createdCase.severity).toBe('medium');
            expect(createdCase.category).toBe('Phishing');
            expect(createdCase.connector.type).toBe('.none');
            expect(createdCase.settings).toEqual({
              syncAlerts: false,
              extractObservables: false,
            });
            expect(createdCase.assignees).toBeUndefined();
            expect(createdCase.customFields).toEqual([]);
          });

          it("resolves the newest template version and records it when templateVersion is 'latest'", async () => {
            casesClientMock.templates.getTemplate = jest.fn().mockResolvedValue({
              ...v2TemplateSO,
              attributes: { ...v2TemplateSO.attributes, templateVersion: 7 },
            });
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: 'latest',
              reopenClosedCases: false,
            });

            expect(casesClientMock.templates.getTemplate).toHaveBeenCalledWith(
              'tmpl-v2-id',
              undefined,
              expect.any(Object)
            );
            const [createdCase] = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases;
            expect(createdCase.template).toEqual({ id: 'tmpl-v2-id', version: 7 });
          });

          it('applies the template connector, settings, and assignees from the v2 definition', async () => {
            const v2TemplateWithConnectorSettingsAssignees = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
description: "Created from v2 template"
tags:
  - v2-tag
severity: medium
category: "Phishing"
connector:
  type: .jira
  id: jira-1
  fields:
    issueType: "10001"
    priority: "High"
    parent: null
settings:
  syncAlerts: true
  extractObservables: true
assignees:
  - uid: assignee-uid-1
fields: []
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithConnectorSettingsAssignees);
            actionsClient.get.mockResolvedValue({ name: 'My Jira' } as Awaited<
              ReturnType<typeof actionsClient.get>
            >);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];

            expect(createdCase.connector).toEqual({
              id: 'jira-1',
              type: '.jira',
              name: 'My Jira',
              fields: {
                issueType: '10001',
                priority: 'High',
                parent: null,
              },
            });
            expect(createdCase.settings).toEqual({
              syncAlerts: true,
              extractObservables: true,
            });
            expect(createdCase.assignees).toEqual([{ uid: 'assignee-uid-1' }]);
            expect(actionsClient.get).toHaveBeenCalledWith({ id: 'jira-1' });
          });

          describe('extractObservables override', () => {
            const v2TemplateWithExtractObservables = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
description: "Created from v2 template"
settings:
  syncAlerts: true
  extractObservables: true
fields: []
`,
              },
            };

            beforeEach(() => {
              casesClientMock.templates.getTemplate = jest
                .fn()
                .mockResolvedValue(v2TemplateWithExtractObservables);
              casesClientMock.cases.bulkGet.mockResolvedValue({
                cases: [],
                errors: [
                  { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
                ],
              });
            });

            it('wins over the template settings value', async () => {
              await connectorExecutor.execute({
                ...params,
                owner: SECURITY_SOLUTION_OWNER,
                templateId: 'tmpl-v2-id',
                templateVersion: '1',
                extractObservables: false,
              });

              expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
                syncAlerts: true,
                extractObservables: false,
              });
            });

            it('falls back to the template settings value when the override is null', async () => {
              await connectorExecutor.execute({
                ...params,
                templateId: 'tmpl-v2-id',
                templateVersion: '1',
                extractObservables: null,
              });

              expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
                syncAlerts: true,
                extractObservables: true,
              });
            });
          });

          it('skips template assignees without a Platinum license so case creation still succeeds', async () => {
            const v2TemplateWithAssignees = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
assignees:
  - uid: assignee-uid-1
fields: []
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithAssignees);

            const connectorExecutorWithoutPlatinum = new CasesConnectorExecutor({
              logger: mockLogger,
              casesOracleService: new CasesOracleServiceMock(),
              casesService: new CasesServiceMock(),
              casesClient: casesClientMock,
              actionsClient,
              spaceId: 'default',
              isTemplatesEnabled: true,
              isAtLeastPlatinum: async () => false,
            });

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutorWithoutPlatinum.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];
            expect(createdCase.assignees).toBeUndefined();
          });

          it('drops empty-uid template assignees', async () => {
            const v2TemplateWithEmptyUid = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
assignees:
  - uid: assignee-uid-1
  - uid: ""
fields: []
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithEmptyUid);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];
            expect(createdCase.assignees).toEqual([{ uid: 'assignee-uid-1' }]);
          });

          it('merges partial template settings over defaults so syncAlerts is always set', async () => {
            const v2TemplateWithPartialSettings = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
settings:
  extractObservables: true
fields: []
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithPartialSettings);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];
            expect(createdCase.settings).toEqual({
              syncAlerts: false,
              extractObservables: true,
            });
          });

          it('falls back to .none when the template connector cannot be resolved', async () => {
            const v2TemplateWithDeletedConnector = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
connector:
  type: .jira
  id: deleted-connector
  fields: null
fields: []
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithDeletedConnector);
            // actionsClient.get rejects by default (see beforeEach).

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];
            expect(createdCase.connector).toEqual({
              id: 'none',
              name: 'none',
              type: ConnectorTypes.none,
              fields: null,
            });
            expect(mockLogger.warn).toHaveBeenCalledWith(
              expect.stringContaining('Dropping template connector default "deleted-connector"')
            );
          });

          it('applies connector, settings, and assignees when bridging a legacy template key to v2', async () => {
            const migratedV2Template = {
              templateId: 'migrated-v2-id',
              name: 'Migrated Template',
              owner: params.owner,
              legacyKey: 'legacy-template-key',
              templateVersion: 2,
              definition: `
name: "Migrated Template"
connector:
  type: .jira
  id: jira-legacy-1
  fields:
    issueType: "10001"
    priority: null
    parent: null
settings:
  syncAlerts: true
  extractObservables: false
assignees:
  - uid: legacy-assignee
fields: []
`,
              deletedAt: null,
              isEnabled: true,
              isLatest: true,
              fieldSearchMatches: false,
            };
            casesClientMock.templates.getAllTemplates.mockResolvedValue({
              templates: [migratedV2Template],
              page: 1,
              perPage: 10000,
              total: 1,
            });
            actionsClient.get.mockResolvedValue({ name: 'Legacy Jira' } as Awaited<
              ReturnType<typeof actionsClient.get>
            >);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'legacy-template-key',
              templateVersion: null,
            });

            const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];
            expect(createdCase.connector).toEqual({
              id: 'jira-legacy-1',
              type: '.jira',
              name: 'Legacy Jira',
              fields: {
                issueType: '10001',
                priority: null,
                parent: null,
              },
            });
            expect(createdCase.settings).toEqual({
              syncAlerts: true,
              extractObservables: false,
            });
            expect(createdCase.assignees).toEqual([{ uid: 'legacy-assignee' }]);
            expect(createdCase.template).toEqual({ id: 'migrated-v2-id', version: 2 });
          });

          it('does not use the v2 template name as the title, letting the Oracle-generated title win', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            expect(bulkCreateCall.cases[0].title).not.toBe('V2 Template');
            expect(bulkCreateCall.cases[0].title).toBe(
              'Test rule - Grouping by A & 0.0.0.1 (Auto-created)'
            );
          });

          it('uses the explicit groupedAlerts title over the Oracle-generated title when provided', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
              groupedAlerts: [{ alerts: params.alerts, grouping: {}, title: 'Explicit title' }],
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            expect(bulkCreateCall.cases[0].title).toBe('Explicit title');
          });

          it('sets the template reference on the created case', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase.template).toEqual({ id: 'tmpl-v2-id', version: 1 });
          });

          it('does not gate the v1 path on the templates feature flag but does not set a template reference', async () => {
            const connectorExecutorWithTemplatesDisabled = new CasesConnectorExecutor({
              logger: mockLogger,
              casesOracleService: new CasesOracleServiceMock(),
              casesService: new CasesServiceMock(),
              casesClient: casesClientMock,
              actionsClient,
              spaceId: 'default',
              isTemplatesEnabled: false,
            });

            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: params.owner,
                customFields: [],
                templates: [],
              },
            ]);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutorWithTemplatesDisabled.execute({
              ...params,
              templateId: null,
              templateVersion: null,
            });

            expect(casesClientMock.templates.getTemplate).not.toHaveBeenCalled();

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            expect(bulkCreateCall.cases[0].template).toBeUndefined();
          });

          it('does not use the v2 template path when isTemplatesEnabled is false, even if templateVersion and templateId are set', async () => {
            const connectorExecutorWithTemplatesDisabled = new CasesConnectorExecutor({
              logger: mockLogger,
              casesOracleService: new CasesOracleServiceMock(),
              casesService: new CasesServiceMock(),
              casesClient: casesClientMock,
              actionsClient,
              spaceId: 'default',
              isTemplatesEnabled: false,
            });

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutorWithTemplatesDisabled.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            expect(casesClientMock.templates.getTemplate).not.toHaveBeenCalled();

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            // Falls back to the v1 path defaults instead of throwing when the SO type is unregistered
            expect(createdCase.description).toContain('Test rule');
            expect(createdCase.template).toBeUndefined();
          });

          it('falls back to default fields when v2 template is not found, logs warn', async () => {
            casesClientMock.templates.getTemplate = jest.fn().mockResolvedValue(undefined);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            // falls back to generated description
            expect(bulkCreateCall.cases[0].description).toContain('Test rule');
          });

          it('does not call templates.getTemplate when templateVersion is null (v1 path)', async () => {
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: params.owner,
                customFields: [],
                templates: [],
              },
            ]);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: null,
              templateVersion: null,
            });

            expect(casesClientMock.templates.getTemplate).not.toHaveBeenCalled();
          });

          it('populates required custom fields with defaults on the v2 path', async () => {
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: params.owner,
                customFields: [
                  {
                    key: 'req-text-key',
                    type: CustomFieldTypes.TEXT,
                    label: 'Required text',
                    required: true,
                    defaultValue: 'default-text',
                  },
                  {
                    key: 'req-toggle-key',
                    type: CustomFieldTypes.TOGGLE,
                    label: 'Required toggle',
                    required: true,
                    defaultValue: null,
                  },
                ],
                templates: [],
              },
            ]);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase.customFields).toEqual([
              { key: 'req-text-key', type: CustomFieldTypes.TEXT, value: 'default-text' },
              { key: 'req-toggle-key', type: CustomFieldTypes.TOGGLE, value: false },
            ]);
          });

          it('populates extended_fields from inline template field defaults on the v2 path', async () => {
            const v2TemplateWithInlineFields = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
description: "Created from v2 template"
fields:
  - name: my_text
    type: keyword
    control: INPUT_TEXT
    label: My text
    metadata:
      default: "hello world"
  - name: my_number
    type: long
    control: INPUT_NUMBER
    label: My number
    metadata:
      default: 42
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithInlineFields);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase[CASE_EXTENDED_FIELDS]).toEqual({
              my_text_as_keyword: 'hello world',
              my_number_as_long: '42',
            });
          });

          it('populates extended_fields by resolving $ref fields from the library on the v2 path', async () => {
            const v2TemplateWithRefField = {
              ...v2TemplateSO,
              attributes: {
                ...v2TemplateSO.attributes,
                definition: `
name: "V2 Template"
fields:
  - $ref: "library-field"
`,
              },
            };
            casesClientMock.templates.getTemplate = jest
              .fn()
              .mockResolvedValue(v2TemplateWithRefField);

            casesClientMock.fieldDefinitions.getFieldDefinitions.mockResolvedValue({
              fieldDefinitions: [
                {
                  fieldDefinitionId: 'fd-1',
                  name: 'library-field',
                  owner: params.owner,
                  definition: `
name: library_field
type: keyword
control: INPUT_TEXT
label: Library field
metadata:
  default: "from-library"
`,
                },
              ],
              total: 1,
            });

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase[CASE_EXTENDED_FIELDS]).toEqual({
              library_field_as_keyword: 'from-library',
            });
          });

          it('does not set extended_fields when the template has no fields', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
            });

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase[CASE_EXTENDED_FIELDS]).toBeUndefined();
          });

          describe('linked-field representation provenance', () => {
            // A legacy required field linked (via legacyKey) to a global definition whose Field
            // Library default legitimately diverged from the legacy configuration default.
            const linkedLegacyField = {
              key: 'req-text-key',
              type: CustomFieldTypes.TEXT,
              label: 'Required text',
              required: true,
              defaultValue: 'legacy',
            };
            const unlinkedLegacyField = {
              key: 'unlinked-key',
              type: CustomFieldTypes.TEXT,
              label: 'Unlinked required text',
              required: true,
              defaultValue: 'unlinked-default',
            };
            const linkedGlobalDefinition = {
              fieldDefinitionId: 'fd-priority',
              name: 'priority',
              owner: params.owner,
              isGlobal: true,
              legacyKey: 'req-text-key',
              definition: `
name: priority
type: keyword
control: INPUT_TEXT
label: Priority
metadata:
  default: "field-library"
`,
            };

            beforeEach(() => {
              casesClientMock.configure.get = jest.fn().mockResolvedValue([
                {
                  owner: params.owner,
                  customFields: [linkedLegacyField, unlinkedLegacyField],
                  templates: [],
                },
              ]);
            });

            it('sends only the v2 value for a linked field whose v1/v2 defaults diverge (no dual-input conflict)', async () => {
              // REGRESSION (the bug this guards): the connector generated BOTH the required
              // legacy default ("legacy") and the linked Field Library default ("field-library")
              // as explicit values. Pairing rejected the whole bulk request as a dual-input
              // conflict, so alert rules created no cases.
              casesClientMock.fieldDefinitions.getFieldDefinitions.mockResolvedValue({
                fieldDefinitions: [linkedGlobalDefinition],
                total: 1,
              });
              casesClientMock.cases.bulkGet.mockResolvedValue({
                cases: [],
                errors: [
                  { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
                ],
              });

              await connectorExecutor.execute({
                ...params,
                templateId: 'tmpl-v2-id',
                templateVersion: '1',
              });

              const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
              const createdCase = bulkCreateCall.cases[0];

              // The linked legacy key is dropped from raw customFields (pairing derives v1 from
              // the v2 value); the unlinked required field keeps its legacy fallback.
              expect(createdCase.customFields).toEqual([
                { key: 'unlinked-key', type: CustomFieldTypes.TEXT, value: 'unlinked-default' },
              ]);
              expect(createdCase[CASE_EXTENDED_FIELDS]).toEqual({
                priority_as_keyword: 'field-library',
              });
            });

            it('keeps the required legacy fallback when the linked definition has no v2 value', async () => {
              const linkedDefinitionWithoutDefault = {
                ...linkedGlobalDefinition,
                definition: `
name: priority
type: keyword
control: INPUT_TEXT
label: Priority
`,
              };
              casesClientMock.fieldDefinitions.getFieldDefinitions.mockResolvedValue({
                fieldDefinitions: [linkedDefinitionWithoutDefault],
                total: 1,
              });
              casesClientMock.cases.bulkGet.mockResolvedValue({
                cases: [],
                errors: [
                  { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
                ],
              });

              await connectorExecutor.execute({
                ...params,
                templateId: 'tmpl-v2-id',
                templateVersion: '1',
              });

              const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
              const createdCase = bulkCreateCall.cases[0];

              // No v2 value was generated for the linked field — its required legacy fallback
              // must remain (pairing then derives the v2 side from it).
              expect(createdCase.customFields).toEqual([
                { key: 'req-text-key', type: CustomFieldTypes.TEXT, value: 'legacy' },
                { key: 'unlinked-key', type: CustomFieldTypes.TEXT, value: 'unlinked-default' },
              ]);
              expect(createdCase[CASE_EXTENDED_FIELDS]).toBeUndefined();
            });

            it('applies the same filtering on the createNewCasesOutOfClosedCases path', async () => {
              casesClientMock.fieldDefinitions.getFieldDefinitions.mockResolvedValue({
                fieldDefinitions: [linkedGlobalDefinition],
                total: 1,
              });
              casesClientMock.cases.bulkGet.mockResolvedValue({
                cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
                errors: [],
              });
              mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

              await connectorExecutor.execute({
                ...params,
                templateId: 'tmpl-v2-id',
                templateVersion: '1',
                reopenClosedCases: false,
              });

              const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
              const createdCase = bulkCreateCall.cases[0];

              expect(createdCase.customFields).toEqual([
                { key: 'unlinked-key', type: CustomFieldTypes.TEXT, value: 'unlinked-default' },
              ]);
              expect(createdCase[CASE_EXTENDED_FIELDS]).toEqual({
                priority_as_keyword: 'field-library',
              });
            });
          });

          it('uses v2 template when creating cases from closed cases (createNewCasesOutOfClosedCases path)', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
              errors: [],
            });

            mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

            await connectorExecutor.execute({
              ...params,
              templateId: 'tmpl-v2-id',
              templateVersion: '1',
              reopenClosedCases: false,
            });

            expect(casesClientMock.templates.getTemplate).toHaveBeenCalledWith(
              'tmpl-v2-id',
              '1',
              expect.any(Object)
            );

            const bulkCreateCall = casesClientMock.cases.bulkCreate.mock.calls[0][0];
            const createdCase = bulkCreateCall.cases[0];

            expect(createdCase.description).toBe('Created from v2 template');
            expect(createdCase.severity).toBe('medium');
          });

          describe('Legacy template key bridge (v1 -> v2)', () => {
            const migratedV2Template = {
              templateId: 'migrated-v2-id',
              name: 'TestTemplateOne',
              owner: params.owner,
              templateVersion: 3,
              deletedAt: null,
              legacyKey: 'legacy-template-key',
              fieldSearchMatches: false,
              definition: `
name: "TestTemplateOne"
description: "Migrated from v1"
severity: medium
fields:
  - name: my_text
    type: keyword
    control: INPUT_TEXT
    label: My text
    metadata:
      default: "bridged value"
`,
            };

            beforeEach(() => {
              casesClientMock.configure.get = jest.fn().mockResolvedValue([
                {
                  owner: params.owner,
                  customFields: [],
                  templates: [
                    { key: 'legacy-template-key', name: 'TestTemplateOne', caseFields: null },
                  ],
                },
              ]);

              casesClientMock.cases.bulkGet.mockResolvedValue({
                cases: [],
                errors: [
                  { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
                ],
              });
            });

            it('bridges a stored legacy template key to the migrated v2 template', async () => {
              casesClientMock.templates.getAllTemplates.mockResolvedValue({
                templates: [migratedV2Template],
                page: 1,
                perPage: 10000,
                total: 1,
              });

              await connectorExecutor.execute({
                ...params,
                templateId: 'legacy-template-key',
                templateVersion: null,
              });

              // Legacy keys are bridged by name via getAllTemplates, not the id+version getTemplate lookup.
              expect(casesClientMock.templates.getTemplate).not.toHaveBeenCalled();

              const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];

              expect(createdCase.description).toBe('Migrated from v1');
              expect(createdCase.severity).toBe('medium');
              expect(createdCase.template).toEqual({ id: 'migrated-v2-id', version: 3 });
              expect(createdCase[CASE_EXTENDED_FIELDS]).toEqual({
                my_text_as_keyword: 'bridged value',
              });
            });

            it('resolves the correct migrated template by legacyKey when two v1 templates shared a name', async () => {
              casesClientMock.templates.getAllTemplates.mockResolvedValue({
                templates: [
                  {
                    ...migratedV2Template,
                    templateId: 'migrated-v2-id-other',
                    legacyKey: 'some-other-key',
                    definition: `
name: "TestTemplateOne"
description: "Wrong sibling"
fields: []
`,
                  },
                  migratedV2Template,
                ],
                page: 1,
                perPage: 10000,
                total: 2,
              });

              await connectorExecutor.execute({
                ...params,
                templateId: 'legacy-template-key',
                templateVersion: null,
              });

              const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];

              expect(createdCase.template).toEqual({ id: 'migrated-v2-id', version: 3 });
              expect(createdCase.description).toBe('Migrated from v1');
            });

            it('falls back to the v1 path when the legacy key has no migrated v2 template', async () => {
              casesClientMock.templates.getAllTemplates.mockResolvedValue({
                templates: [],
                page: 1,
                perPage: 10000,
                total: 0,
              });

              await connectorExecutor.execute({
                ...params,
                templateId: 'legacy-template-key',
                templateVersion: null,
              });

              const createdCase = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0];

              expect(createdCase.template).toBeUndefined();
              expect(createdCase[CASE_EXTENDED_FIELDS]).toBeUndefined();
            });
          });
        });

        describe('Owner default settings', () => {
          const mockCaseNotFound = () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: [
                { caseId: 'mock-id-1', error: 'Not found', message: 'Not found', status: 404 },
              ],
            });
          };

          it('uses extractObservables from the space configuration', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates: [],
                extractObservables: true,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: true,
            });
          });

          it('falls back to the owner default when no space configuration exists', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([]);

            await connectorExecutor.execute({
              ...params,
              owner: OBSERVABILITY_OWNER,
              templateId: null,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: false,
              extractObservables: false,
            });
          });

          it('falls back to true for securitySolution when no space configuration exists', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: true,
            });
          });

          it('uses space config extractObservables: false when explicitly set', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates: [],
                extractObservables: false,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: false,
            });
          });

          it('per-rule extractObservables override wins over space config default', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates: [],
                extractObservables: true,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
              extractObservables: false,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: false,
            });
          });

          it('per-rule extractObservables: true overrides space config false', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates: [],
                extractObservables: false,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
              extractObservables: true,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: true,
            });
          });

          it('per-rule extractObservables: null inherits space config', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates: [],
                extractObservables: true,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              templateId: null,
              extractObservables: null,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: true,
              extractObservables: true,
            });
          });

          it('ignores the per-rule override for an owner that disables observables', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([]);

            await connectorExecutor.execute({
              ...params,
              owner: OBSERVABILITY_OWNER,
              templateId: null,
              extractObservables: true,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: false,
              extractObservables: false,
            });
          });

          it('ignores the per-rule override for an owner that does not auto-extract by default (Stack)', async () => {
            mockCaseNotFound();
            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: 'cases',
                customFields: [],
                templates: [],
                extractObservables: false,
              },
            ]);

            await connectorExecutor.execute({
              ...params,
              owner: 'cases',
              templateId: null,
              extractObservables: true,
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].settings).toEqual({
              syncAlerts: false,
              extractObservables: false,
            });
          });
        });

        describe('extractObservables source map', () => {
          const legacyTemplateKey = 'source-legacy-template';
          const v2TemplateId = 'source-v2-template';
          const caseIds = ['mock-id-1', 'mock-id-2', 'mock-id-3'];

          const mockAllCasesNotFound = () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [],
              errors: caseIds.map((caseId) => ({
                caseId,
                error: 'Not found',
                message: 'Not found',
                status: 404,
              })),
            });
          };

          const getBulkCreateCall = () => {
            const [[data, options]] = casesClientMock.cases.bulkCreate.mock.calls;
            return { data, options };
          };

          /** Sets up the builder under test and returns the template params of the run. */
          const setUpBuilder = ({
            builder,
            templateSetsExtractObservables,
          }: {
            builder: 'legacy-no-template' | 'legacy-template' | 'v2-template';
            templateSetsExtractObservables: boolean;
          }) => {
            if (builder === 'v2-template') {
              casesClientMock.templates.getTemplate = jest.fn().mockResolvedValue({
                id: v2TemplateId,
                type: 'cases-templates',
                references: [],
                attributes: {
                  templateId: v2TemplateId,
                  name: 'Source template',
                  owner: SECURITY_SOLUTION_OWNER,
                  definition: `
name: "Source template"
settings:
  syncAlerts: true${templateSetsExtractObservables ? '\n  extractObservables: false' : ''}
fields: []
`,
                  templateVersion: 1,
                  deletedAt: null,
                  isEnabled: true,
                  isLatest: true,
                },
              });
              return { templateId: v2TemplateId, templateVersion: '1' };
            }

            casesClientMock.configure.get = jest.fn().mockResolvedValue([
              {
                owner: SECURITY_SOLUTION_OWNER,
                customFields: [],
                templates:
                  builder === 'legacy-template'
                    ? [
                        {
                          key: legacyTemplateKey,
                          name: 'Source legacy template',
                          caseFields: {
                            settings: {
                              syncAlerts: true,
                              ...(templateSetsExtractObservables
                                ? { extractObservables: false }
                                : {}),
                            },
                          },
                        },
                      ]
                    : [],
                extractObservables: true,
              },
            ]);

            return {
              templateId: builder === 'legacy-template' ? legacyTemplateKey : null,
              templateVersion: null,
            };
          };

          const overrides = [undefined, null, true, false] as const;
          const builders = ['legacy-no-template', 'legacy-template', 'v2-template'] as const;

          const table = builders.flatMap((builder) =>
            [false, true]
              // A case without a template cannot get a value from a template.
              .filter((templateSets) => builder !== 'legacy-no-template' || !templateSets)
              .flatMap((templateSetsExtractObservables) =>
                overrides.map((override) => {
                  // The space default is `true`. The template value, when set, is `false`.
                  const baselineValue = !templateSetsExtractObservables;
                  const baselineSource: ExtractObservablesSource = templateSetsExtractObservables
                    ? 'template'
                    : 'space_default';

                  return {
                    builder,
                    templateSetsExtractObservables,
                    override,
                    // An override that equals the baseline value is not a rule choice.
                    expected:
                      override == null || override === baselineValue
                        ? baselineSource
                        : ('rule' as ExtractObservablesSource),
                  };
                })
              )
          );

          it.each(table)(
            'stores "$expected" for every created case: $builder, template sets value: $templateSetsExtractObservables, override: $override',
            async ({ builder, templateSetsExtractObservables, override, expected }) => {
              mockAllCasesNotFound();
              const templateParams = setUpBuilder({ builder, templateSetsExtractObservables });

              await connectorExecutor.execute({
                ...params,
                owner: SECURITY_SOLUTION_OWNER,
                ...templateParams,
                extractObservables: override,
              });

              expect(casesClientMock.cases.bulkCreate).toHaveBeenCalledTimes(1);
              const { data, options } = getBulkCreateCall();

              expect(data.cases.map(({ id }) => id)).toEqual(caseIds);
              expect(options).toEqual({
                relaxRequiredFields: true,
                extractObservablesSourceByCaseId: new Map(caseIds.map((id) => [id, expected])),
              });
              data.cases.forEach(({ settings }) => {
                expect(settings).not.toHaveProperty('extractObservablesSource');
              });
            }
          );

          it('stores "space_default" when the owner ignores the per-rule override', async () => {
            mockAllCasesNotFound();

            await connectorExecutor.execute({
              ...params,
              owner: OBSERVABILITY_OWNER,
              templateId: null,
              extractObservables: true,
            });

            expect(getBulkCreateCall().options?.extractObservablesSourceByCaseId).toEqual(
              new Map(caseIds.map((id) => [id, 'space_default']))
            );
          });

          it('stores the source for cases created out of closed cases', async () => {
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
              errors: [],
            });
            mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

            await connectorExecutor.execute({
              ...params,
              owner: SECURITY_SOLUTION_OWNER,
              reopenClosedCases: false,
              extractObservables: false,
            });

            const { data, options } = getBulkCreateCall();
            expect(data.cases).toHaveLength(1);
            expect(options).toEqual({
              relaxRequiredFields: true,
              extractObservablesSourceByCaseId: new Map([[data.cases[0].id, 'rule']]),
            });
            expect(data.cases[0].settings).not.toHaveProperty('extractObservablesSource');
          });
        });

        describe('Custom Fields', () => {
          const mockOwner = params.owner;
          const mockConfiguration = [
            {
              owner: mockOwner,
              customFields: [
                {
                  key: 'first_key',
                  type: CustomFieldTypes.TEXT,
                  label: 'text 1',
                  required: true,
                  defaultValue: 'default value',
                },
                {
                  key: 'second_key',
                  type: CustomFieldTypes.TOGGLE,
                  label: 'toggle 1',
                  required: true,
                  defaultValue: true,
                },
                {
                  key: 'third_key',
                  type: CustomFieldTypes.TEXT,
                  label: 'text 2',
                  required: true,
                  // no defaultValue
                },
                {
                  key: 'fourth_key',
                  type: CustomFieldTypes.TOGGLE,
                  label: 'toggle 2',
                  required: true,
                  // no defaultValue
                },
              ],
            },
          ];

          it('creates non existing cases with required custom fields correctly', async () => {
            casesClientMock.configure.get = jest.fn().mockResolvedValue(mockConfiguration);

            casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[2]] });
            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [cases[0], cases[1]],
              errors: [
                {
                  error: 'Not found',
                  message: 'Not found',
                  status: 404,
                  caseId: 'mock-id-3',
                },
              ],
            });

            await connectorExecutor.execute(params);

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
              Object {
                "cases": Array [
                  Object {
                    "connector": Object {
                      "fields": null,
                      "id": "none",
                      "name": "none",
                      "type": ".none",
                    },
                    "customFields": Array [
                      Object {
                        "key": "first_key",
                        "type": "text",
                        "value": "default value",
                      },
                      Object {
                        "key": "second_key",
                        "type": "toggle",
                        "value": true,
                      },
                      Object {
                        "key": "third_key",
                        "type": "text",
                        "value": "N/A",
                      },
                      Object {
                        "key": "fourth_key",
                        "type": "toggle",
                        "value": false,
                      },
                    ],
                    "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: B\` and \`dest.ip: 0.0.0.3\`.",
                    "id": "mock-id-3",
                    "owner": "cases",
                    "settings": Object {
                      "extractObservables": false,
                      "syncAlerts": false,
                    },
                    "tags": Array [
                      "auto-generated",
                      "rule:rule-test-id",
                      "host.name",
                      "host.name:B",
                      "dest.ip",
                      "dest.ip:0.0.0.3",
                      "rule",
                      "test",
                    ],
                    "title": "Test rule - Grouping by B & 0.0.0.3 (Auto-created)",
                  },
                ],
              }
            `);
          });

          it('creates new cases with required custom fields if reopenClosedCases=false and there are closed cases', async () => {
            casesClientMock.configure.get = jest.fn().mockResolvedValue(mockConfiguration);

            casesClientMock.cases.bulkGet.mockResolvedValue({
              cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
              errors: [],
            });

            mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

            await connectorExecutor.execute({
              ...params,
              reopenClosedCases: false,
            });

            expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
              { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
            ]);

            // The connector is an automated caller: required-field enforcement must be relaxed
            // on this create path too, not only on upsertCases.
            expect(casesClientMock.cases.bulkCreate.mock.calls[0][1]).toEqual({
              relaxRequiredFields: true,
              extractObservablesSourceByCaseId: new Map([['mock-id-4', 'space_default']]),
            });

            expect(casesClientMock.cases.bulkCreate.mock.calls[0][0]).toMatchInlineSnapshot(`
              Object {
                "cases": Array [
                  Object {
                    "connector": Object {
                      "fields": null,
                      "id": "none",
                      "name": "none",
                      "type": ".none",
                    },
                    "customFields": Array [
                      Object {
                        "key": "first_key",
                        "type": "text",
                        "value": "default value",
                      },
                      Object {
                        "key": "second_key",
                        "type": "toggle",
                        "value": true,
                      },
                      Object {
                        "key": "third_key",
                        "type": "text",
                        "value": "N/A",
                      },
                      Object {
                        "key": "fourth_key",
                        "type": "toggle",
                        "value": false,
                      },
                    ],
                    "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`host.name: A\` and \`dest.ip: 0.0.0.1\`.",
                    "id": "mock-id-4",
                    "owner": "cases",
                    "settings": Object {
                      "extractObservables": false,
                      "syncAlerts": false,
                    },
                    "tags": Array [
                      "auto-generated",
                      "rule:rule-test-id",
                      "host.name",
                      "host.name:A",
                      "dest.ip",
                      "dest.ip:0.0.0.1",
                      "rule",
                      "test",
                    ],
                    "title": "Test rule - Grouping by A & 0.0.0.1 (Auto-created)",
                  },
                ],
              }
            `);
          });
        });
      });

      describe('Alerts', () => {
        it('attach the alerts to the correct cases correctly', async () => {
          await connectorExecutor.execute(params);

          expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
        });

        it('attach alerts with nested grouping', async () => {
          await connectorExecutor.execute({ ...params, alerts: alertsNested });

          expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
        });

        it('attaches alerts to reopened cases', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          casesClientMock.cases.bulkUpdate.mockResolvedValue([
            {
              ...cases[0],
              status: CaseStatuses.open,
            },
          ]);

          await connectorExecutor.execute({
            ...params,
            reopenClosedCases: true,
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-1',
            attachments: [
              {
                attachmentId: ['alert-id-0', 'alert-id-2'],
                metadata: {
                  index: ['alert-index-0', 'alert-index-2'],
                  rule: {
                    id: 'rule-test-id',
                    name: 'Test rule',
                  },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });

        it('attaches alerts to new created cases if they were closed', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({
            cases: [{ ...cases[0], id: 'mock-id-4' }],
          });

          await connectorExecutor.execute({
            ...params,
            reopenClosedCases: false,
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-4',
            attachments: [
              {
                attachmentId: ['alert-id-0', 'alert-id-2'],
                metadata: {
                  index: ['alert-index-0', 'alert-index-2'],
                  rule: {
                    id: 'rule-test-id',
                    name: 'Test rule',
                  },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });

        it('does not attach alerts to cases that have surpass the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], totalAlerts: MAX_ALERTS_PER_CASE }],
            errors: [],
          });

          await connectorExecutor.execute(params);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(0);
          expect(mockLogger.warn).toHaveBeenCalledWith(
            'Cases with ids "mock-id-1" contain more than 1000 alerts. The new alerts will not be attached to the cases. Total new alerts: 1',
            { tags: ['cases-connector', 'rule:rule-test-id'], labels: {} }
          );
        });

        it('does not attach alerts to cases when attaching the new alerts will surpass the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [
              {
                ...cases[0],
                totalAlerts: MAX_ALERTS_PER_CASE - groupedAlertsWithOracleKey[0].alerts.length + 1,
              },
            ],
            errors: [],
          });

          await connectorExecutor.execute(params);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(0);
          expect(mockLogger.warn).toHaveBeenCalledWith(
            'Cases with ids "mock-id-1" contain more than 1000 alerts. The new alerts will not be attached to the cases. Total new alerts: 1',
            { tags: ['cases-connector', 'rule:rule-test-id'], labels: {} }
          );
        });

        it('attach alerts to cases when attaching the new alerts will be equal to the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [
              {
                ...cases[0],
                totalAlerts: MAX_ALERTS_PER_CASE - groupedAlertsWithOracleKey[0].alerts.length,
              },
            ],
            errors: [],
          });

          await connectorExecutor.execute(params);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
        });

        it('sets rule info to null when `source` is `attack`', async () => {
          await connectorExecutor.execute({ ...params, source: 'attack' });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(3);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-1',
            attachments: [
              {
                attachmentId: ['alert-id-0', 'alert-id-2'],
                metadata: {
                  index: ['alert-index-0', 'alert-index-2'],
                  rule: { id: null, name: null },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
            caseId: 'mock-id-2',
            attachments: [
              {
                attachmentId: ['alert-id-1'],
                metadata: { index: ['alert-index-1'], rule: { id: null, name: null } },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(3, {
            caseId: 'mock-id-3',
            attachments: [
              {
                attachmentId: ['alert-id-3'],
                metadata: { index: ['alert-index-3'], rule: { id: null, name: null } },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });
      });

      describe('Error handling', () => {
        it('throws an error when bulk getting records and there are different errors from 404', async () => {
          mockBulkGetRecords.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'getting records: mockBulkGetRecords error',
              statusCode: 409,
              error: 'Conflict',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Input not accepted',
              statusCode: 400,
              error: 'Bad request',
            },
          ]);

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"Conflict: getting records: mockBulkGetRecords error"`
          );

          expect(mockBulkCreateRecords).not.toHaveBeenCalled();
        });

        it('throws an error when bulk creating non found records and there is an error', async () => {
          mockBulkCreateRecords.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'creating records: mockBulkCreateRecords error',
              statusCode: 400,
              error: 'Bad request',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Version mismatch',
              statusCode: 409,
              error: 'Conflict',
            },
          ]);

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"Bad request: creating records: mockBulkCreateRecords error"`
          );

          expect(casesClientMock.cases.bulkGet).not.toHaveBeenCalled();
        });

        it('throws an error when updating the counter if the time window has passed and there is an error', async () => {
          dateMathMock.parse.mockImplementation(() => moment('2023-11-10T10:23:42.769Z'));

          mockBulkUpdateRecord.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'timeWindow: bulkUpdateRecord error',
              statusCode: 400,
              error: 'Bad request',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Version mismatch',
              statusCode: 409,
              error: 'Conflict',
            },
          ]);

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"Bad request: timeWindow: bulkUpdateRecord error"`
          );

          expect(casesClientMock.cases.bulkGet).not.toHaveBeenCalled();
        });

        it('throws an error when bulk getting cases and there are different errors from 404', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [cases[0], cases[1]],
            errors: [
              {
                error: 'Forbidden',
                message: 'getting cases: bulkGet error',
                status: 403,
                caseId: 'mock-id-3',
              },
              {
                message: 'Input not accepted',
                status: 400,
                error: 'Bad request',
                caseId: 'mock-id-4',
              },
            ],
          });

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(`"Forbidden: getting cases: bulkGet error"`);

          expect(casesClientMock.cases.bulkCreate).not.toHaveBeenCalled();
        });

        it('throws an error when bulk creating non found cases and there is an error', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [cases[0], cases[1]],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-3',
              },
            ],
          });

          casesClientMock.cases.bulkCreate.mockRejectedValue(
            new CaseError('creating non found cases: bulkCreate error')
          );

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"creating non found cases: bulkCreate error"`
          );

          expect(casesClientMock.attachments.bulkCreate).not.toHaveBeenCalled();
        });

        it('throws an error when reopening cases and there is an error', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          casesClientMock.cases.bulkUpdate.mockRejectedValue(
            new CaseError('reopening closed cases: bulkUpdate error')
          );

          await expect(() =>
            connectorExecutor.execute({
              ...params,
              reopenClosedCases: true,
            })
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"reopening closed cases: bulkUpdate error"`
          );

          expect(casesClientMock.attachments.bulkCreate).not.toHaveBeenCalled();
        });

        it('throws an error when creating new cases for closed cases and increasing the counters returns an error', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          mockBulkUpdateRecord.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'creating new cases for closed cases: bulkUpdateRecord error',
              statusCode: 400,
              error: 'Bad request',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Version mismatch',
              statusCode: 409,
              error: 'Conflict',
            },
          ]);

          await expect(() =>
            connectorExecutor.execute({
              ...params,
              reopenClosedCases: false,
            })
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"Bad request: creating new cases for closed cases: bulkUpdateRecord error"`
          );

          expect(casesClientMock.cases.bulkCreate).not.toHaveBeenCalled();
        });

        it('throws an error when creating new cases for closed cases and there is an error', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);

          casesClientMock.cases.bulkCreate.mockRejectedValue(
            new CaseError('creating non found cases: bulkCreate error')
          );

          await expect(() =>
            connectorExecutor.execute({
              ...params,
              reopenClosedCases: false,
            })
          ).rejects.toThrowErrorMatchingInlineSnapshot(
            `"creating non found cases: bulkCreate error"`
          );

          expect(casesClientMock.attachments.bulkCreate).not.toHaveBeenCalled();
        });

        it('throws an error if there is an error when attaching alerts to cases', async () => {
          casesClientMock.attachments.bulkCreate.mockRejectedValue(
            new CaseError('attaching alerts: bulkCreate error')
          );

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(`"attaching alerts: bulkCreate error"`);
        });

        it('throws an error if there is an error when fetching configurations', async () => {
          casesClientMock.configure.get = jest
            .fn()
            .mockRejectedValue(new CaseError('get configuration error'));

          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await expect(() =>
            connectorExecutor.execute(params)
          ).rejects.toThrowErrorMatchingInlineSnapshot(`"get configuration error"`);
        });
      });

      describe('Non grouped alerts', () => {
        it('attaches the non grouped alerts to a case correctly when no alerts have the fields set in groupingBy', async () => {
          await connectorExecutor.execute({
            ...params,
            groupingBy: ['does.not.exists'],
          });

          expect(mockGetRecordId).toHaveBeenCalledWith({
            ruleId: rule.id,
            grouping: { 'does.not.exists': 'unknown' },
            owner,
            spaceId: 'default',
          });

          expect(mockBulkGetRecords).toHaveBeenCalledWith(['so-oracle-record-0']);

          expect(mockGetCaseId).toHaveBeenCalledWith({
            ruleId: rule.id,
            grouping: { 'does.not.exists': 'unknown' },
            owner,
            spaceId: 'default',
            counter: 1,
          });

          expect(casesClientMock.cases.bulkGet).toHaveBeenCalledWith({
            ids: ['mock-id-1'],
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-1',
            attachments: [
              {
                attachmentId: alerts.map((alert) => alert._id),
                metadata: {
                  index: alerts.map((alert) => alert._index),
                  rule: {
                    id: 'rule-test-id',
                    name: 'Test rule',
                  },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });

        it('attaches the non grouped alerts to a case correctly when some alerts do not have the fields set in groupingBy', async () => {
          mockBulkGetRecords.mockResolvedValue([
            ...oracleRecords,
            {
              id: 'so-oracle-record-3',
              version: 'so-version-1',
              counter: 1,
              cases: [],
              rules: [],
              grouping: {},
              createdAt: '2023-10-12T10:23:42.769Z',
              updatedAt: '2023-10-12T10:23:42.769Z',
            },
          ]);

          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [...cases, { ...cases[2], id: 'mock-id-4' }],
            errors: [],
          });

          await connectorExecutor.execute({
            ...params,
            alerts: alertsWithNoGrouping,
          });

          expect(mockGetRecordId).toHaveBeenCalledTimes(4);
          expect(mockGetRecordId).toHaveBeenNthCalledWith(4, {
            ruleId: rule.id,
            grouping: {
              'dest.ip': 'unknown',
              'host.name': 'unknown',
            },
            owner,
            spaceId: 'default',
          });

          expect(mockBulkGetRecords).toHaveBeenCalledWith([
            'so-oracle-record-0',
            'so-oracle-record-1',
            'so-oracle-record-2',
            'so-oracle-record-3',
          ]);

          expect(mockGetCaseId).toHaveBeenCalledTimes(4);
          expect(mockGetCaseId).toHaveBeenNthCalledWith(3, {
            ruleId: rule.id,
            grouping: {
              'dest.ip': 'unknown',
              'host.name': 'unknown',
            },
            owner,
            spaceId: 'default',
            counter: 1,
          });

          expect(casesClientMock.cases.bulkGet).toHaveBeenCalledWith({
            ids: ['mock-id-1', 'mock-id-2', 'mock-id-3', 'mock-id-4'],
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(4);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(3, {
            caseId: 'mock-id-3',
            attachments: [
              {
                attachmentId: ['alert-id-4', 'alert-id-5'],
                metadata: {
                  index: ['alert-index-4', 'alert-index-5'],
                  rule: {
                    id: 'rule-test-id',
                    name: 'Test rule',
                  },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });
      });
    });
  });

  /**
   * In this testing group we test
   * only the functionality that differs
   * from the testing with grouping
   */
  describe('Without grouping', () => {
    beforeEach(() => {
      jest.clearAllMocks();

      // @ts-expect-error: other properties are not required
      CasesOracleServiceMock.mockImplementation(() => {
        return {
          getRecordId: mockGetRecordId.mockImplementation(
            () => `so-oracle-record-${oracleIdCounter++}`
          ),
          bulkGetRecords: mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]),
          bulkCreateRecord: mockBulkCreateRecords.mockResolvedValue([]),
        };
      });

      // @ts-expect-error: other properties are not required
      CasesServiceMock.mockImplementation(() => {
        return {
          getCaseId: mockGetCaseId.mockImplementation(() => `mock-id-${++caseIdCounter}`),
        };
      });

      casesClientMock.cases.bulkGet.mockResolvedValue({ cases: [cases[0]], errors: [] });
      casesClientMock.attachments.bulkCreate.mockResolvedValue([]);

      getCasesClient.mockReturnValue(casesClientMock);

      connectorExecutor = new CasesConnectorExecutor({
        logger: mockLogger,
        casesOracleService: new CasesOracleServiceMock(),
        casesService: new CasesServiceMock(),
        casesClient: casesClientMock,
        actionsClient,
        spaceId: 'default',
      });
    });

    describe('Oracle records', () => {
      it('generates the oracle keys correctly with no grouping', async () => {
        await connectorExecutor.execute({ ...params, groupingBy: [] });

        expect(mockGetRecordId).toHaveBeenCalledTimes(1);

        expect(mockGetRecordId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
        });
      });

      it('gets the oracle records correctly', async () => {
        await connectorExecutor.execute({ ...params, groupingBy: [] });

        expect(mockBulkGetRecords).toHaveBeenCalledWith(['so-oracle-record-0']);
      });
    });

    describe('Cases', () => {
      it('generates the case ids correctly', async () => {
        await connectorExecutor.execute({ ...params, groupingBy: [] });

        expect(mockGetCaseId).toHaveBeenCalledTimes(1);

        expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
          counter: 1,
        });
      });

      it('gets the cases correctly', async () => {
        await connectorExecutor.execute({ ...params, groupingBy: [] });

        expect(casesClientMock.cases.bulkGet).toHaveBeenCalledWith({
          ids: ['mock-id-1'],
        });
      });
    });

    describe('Alerts', () => {
      it('attach all alerts to the same case when the grouping is not defined', async () => {
        await connectorExecutor.execute({ ...params, groupingBy: [] });

        expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);

        expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
          caseId: 'mock-id-1',
          attachments: [
            {
              attachmentId: alerts.map((alert) => alert._id),
              metadata: {
                index: alerts.map((alert) => alert._index),
                rule: {
                  id: 'rule-test-id',
                  name: 'Test rule',
                },
              },
              owner: 'securitySolution',
              type: 'security.alert',
            },
          ],
        });
      });
    });
  });

  describe('Retries', () => {
    it('attaches the alerts correctly when bulkGetRecords fails', async () => {
      mockBulkGetRecords
        .mockResolvedValueOnce([
          {
            id: groupedAlertsWithOracleKey[2].oracleKey,
            type: CASE_RULES_SAVED_OBJECT,
            message: 'getting records: mockBulkGetRecords error',
            statusCode: 409,
            error: 'Conflict',
          },
        ])
        .mockResolvedValueOnce(oracleRecords);

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: getting records: mockBulkGetRecords error"`
      );

      resetCounters();

      // retry
      await connectorExecutor.execute(params);

      expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
    });

    it('attaches the alerts correctly when bulkCreateRecord fails', async () => {
      mockBulkCreateRecords
        .mockResolvedValueOnce([
          {
            id: groupedAlertsWithOracleKey[2].oracleKey,
            type: CASE_RULES_SAVED_OBJECT,
            message: 'creating records: bulkCreateRecord error',
            statusCode: 409,
            error: 'Conflict',
          },
        ])
        .mockResolvedValueOnce([createdOracleRecord]);

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: creating records: bulkCreateRecord error"`
      );

      resetCounters();

      // retry
      await connectorExecutor.execute(params);

      expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
    });

    it('attaches the alerts correctly while creating a record and another node has already created it', async () => {
      // the last record in oracleRecords is a 404
      mockBulkGetRecords
        .mockResolvedValueOnce(oracleRecords)
        .mockResolvedValueOnce([oracleRecords[0], oracleRecords[1], createdOracleRecord]);

      mockBulkCreateRecords.mockResolvedValueOnce([
        {
          id: groupedAlertsWithOracleKey[2].oracleKey,
          type: CASE_RULES_SAVED_OBJECT,
          message: 'creating records: bulkCreateRecord error',
          statusCode: 409,
          error: 'Conflict',
        },
      ]);

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: creating records: bulkCreateRecord error"`
      );

      resetCounters();

      // retry
      await connectorExecutor.execute(params);

      // called only once when the conflict occurs
      expect(mockBulkCreateRecords).toHaveBeenCalledTimes(1);
      expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
    });

    it('attaches the alerts correctly when increasing the counter (time window) fails', async () => {
      dateMathMock.parse.mockImplementation(() => moment('2023-11-10T10:23:42.769Z'));

      mockBulkUpdateRecord
        .mockResolvedValueOnce([
          {
            id: groupedAlertsWithOracleKey[2].oracleKey,
            type: CASE_RULES_SAVED_OBJECT,
            message: 'updating records: mockBulkUpdateRecord error',
            statusCode: 409,
            error: 'Conflict',
          },
        ])
        .mockResolvedValueOnce([{ ...oracleRecords[0], counter: 2 }]);

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: updating records: mockBulkUpdateRecord error"`
      );

      resetCounters();

      mockGetCaseId
        .mockReturnValueOnce('mock-id-4')
        .mockReturnValueOnce('mock-id-1')
        .mockReturnValueOnce('mock-id-2');

      casesClientMock.cases.bulkGet.mockResolvedValue({
        cases: [cases[0], cases[1]],
        errors: [
          {
            error: 'Not found',
            message: 'Not found',
            status: 404,
            caseId: 'mock-id-4',
          },
        ],
      });

      casesClientMock.cases.bulkCreate.mockResolvedValue({
        cases: [{ ...cases[0], id: 'mock-id-4' }],
      });

      // retry
      await connectorExecutor.execute(params);

      expectCasesToHaveTheCorrectAlertsAttachedWithGroupingAndIncreasedCounter(casesClientMock);
    });

    it('attaches the alerts correctly when increasing the counter (time window) and another node has already increased it', async () => {
      dateMathMock.parse.mockImplementation(() => moment('2023-10-11T10:23:42.769Z'));

      mockBulkGetRecords
        // counter is 1
        .mockResolvedValueOnce([oracleRecords[0], oracleRecords[1]])
        .mockResolvedValueOnce([
          {
            ...createdOracleRecord,
            // another node increased the counter
            counter: 2,
            id: groupedAlertsWithOracleKey[0].oracleKey,
            grouping: groupedAlertsWithOracleKey[0].grouping,
            version: 'so-version-3',
            createdAt: '2023-11-13T10:23:42.769Z',
            updatedAt: '2023-11-13T10:23:42.769Z',
          },
          oracleRecords[1],
        ]);

      // conflict error. Another node had updated the record.
      mockBulkUpdateRecord.mockResolvedValueOnce([
        {
          id: groupedAlertsWithOracleKey[0].oracleKey,
          type: CASE_RULES_SAVED_OBJECT,
          message: 'updating records: mockBulkUpdateRecord error',
          statusCode: 409,
          error: 'Conflict',
        },
      ]);

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: updating records: mockBulkUpdateRecord error"`
      );

      resetCounters();

      mockGetCaseId.mockReturnValueOnce('mock-id-4').mockReturnValueOnce('mock-id-2');

      casesClientMock.cases.bulkGet.mockResolvedValue({
        cases: [cases[1]],
        errors: [
          {
            error: 'Not found',
            message: 'Not found',
            status: 404,
            caseId: 'mock-id-4',
          },
        ],
      });

      casesClientMock.cases.bulkCreate.mockResolvedValue({
        cases: [{ ...cases[0], id: 'mock-id-4' }],
      });

      // retry
      await connectorExecutor.execute(params);

      expect(mockGetCaseId).toHaveBeenCalledTimes(2);
      // case ID is constructed with the new counter and the correct grouping
      expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
        ruleId: rule.id,
        grouping: groupedAlertsWithOracleKey[0].grouping,
        owner,
        spaceId: 'default',
        counter: 2,
      });

      expect(mockGetCaseId).toHaveBeenNthCalledWith(2, {
        ruleId: rule.id,
        grouping: groupedAlertsWithOracleKey[1].grouping,
        owner,
        spaceId: 'default',
        counter: 1,
      });

      // called only once when the conflict occurs
      expect(mockBulkUpdateRecord).toHaveBeenCalledTimes(1);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(2);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-4',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('attaches the alerts correctly when creating a case and another node has already created', async () => {
      mockBulkGetRecords.mockResolvedValueOnce([
        oracleRecords[0],
        oracleRecords[1],
        createdOracleRecord,
      ]);

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [cases[0], cases[1]],
          errors: [
            {
              error: 'Not found',
              message: 'Not found',
              status: 404,
              caseId: 'mock-id-3',
            },
          ],
        })
        .mockResolvedValueOnce({
          cases,
          errors: [],
        });

      casesClientMock.cases.bulkCreate.mockRejectedValue(
        new CaseError('creating non found cases: bulkCreate error')
      );

      await expect(() =>
        connectorExecutor.execute(params)
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"creating non found cases: bulkCreate error"`);

      resetCounters();

      // retry
      await connectorExecutor.execute(params);

      // called only once when the conflict occurs
      expect(casesClientMock.cases.bulkCreate).toHaveBeenCalledTimes(1);

      expectCasesToHaveTheCorrectAlertsAttachedWithGrouping(casesClientMock);
    });

    it('attaches the alerts correctly when reopening a case and another node has already reopened it', async () => {
      mockBulkGetRecords.mockResolvedValueOnce([oracleRecords[0], oracleRecords[1]]);

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
          errors: [],
        })
        .mockResolvedValueOnce({
          cases: [cases[0], cases[1]],
          errors: [],
        });

      casesClientMock.cases.bulkUpdate.mockRejectedValue(
        new CaseError('reopening closed cases: bulkUpdate error')
      );

      await expect(() =>
        connectorExecutor.execute({
          ...params,
          reopenClosedCases: true,
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"reopening closed cases: bulkUpdate error"`);

      resetCounters();

      // retry
      await connectorExecutor.execute({
        ...params,
        reopenClosedCases: true,
      });

      // called only once when the conflict occurs
      expect(casesClientMock.cases.bulkUpdate).toHaveBeenCalledTimes(1);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(2);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('attaches the alerts correctly when increasing the counter (closed case) and another node has already increased it', async () => {
      mockBulkGetRecords
        .mockResolvedValueOnce([oracleRecords[0], oracleRecords[1]])
        .mockResolvedValueOnce([updatedCounterOracleRecord, oracleRecords[1]]);

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
          errors: [],
        })
        .mockResolvedValueOnce({
          cases: [{ ...cases[0], id: 'mock-id-4' }, cases[1]],
          errors: [],
        });

      // conflict error. Another node had updated the record.
      mockBulkUpdateRecord.mockResolvedValueOnce([
        {
          id: groupedAlertsWithOracleKey[0].oracleKey,
          type: CASE_RULES_SAVED_OBJECT,
          message: 'updating records: mockBulkUpdateRecord error',
          statusCode: 409,
          error: 'Conflict',
        },
      ]);

      await expect(() =>
        connectorExecutor.execute({
          ...params,
          reopenClosedCases: false,
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Conflict: updating records: mockBulkUpdateRecord error"`
      );

      resetCounters();

      mockGetCaseId.mockReturnValueOnce('mock-id-4').mockReturnValueOnce('mock-id-2');

      // retry
      await connectorExecutor.execute({
        ...params,
        reopenClosedCases: false,
      });

      // called only once when the conflict occurs
      expect(mockBulkUpdateRecord).toHaveBeenCalledTimes(1);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(2);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-4',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('attaches the alerts correctly when creating a case for a closed and another node has already created it', async () => {
      mockBulkGetRecords
        .mockResolvedValueOnce([oracleRecords[0], oracleRecords[1]])
        .mockResolvedValueOnce([updatedCounterOracleRecord, oracleRecords[1]]);

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [{ ...cases[0], status: CaseStatuses.closed }, cases[1]],
          errors: [],
        })
        .mockResolvedValueOnce({
          cases: [{ ...cases[0], id: 'mock-id-4' }, cases[1]],
          errors: [],
        });

      mockBulkUpdateRecord.mockResolvedValueOnce([updatedCounterOracleRecord]);

      casesClientMock.cases.bulkCreate.mockRejectedValue(
        new CaseError('creating new case for closed case: bulkCreate error')
      );

      await expect(() =>
        connectorExecutor.execute({
          ...params,
          reopenClosedCases: false,
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"creating new case for closed case: bulkCreate error"`
      );

      resetCounters();

      mockGetCaseId.mockReturnValueOnce('mock-id-4').mockReturnValueOnce('mock-id-2');

      // retry
      await connectorExecutor.execute({
        ...params,
        reopenClosedCases: false,
      });

      // called only once when the conflict occurs
      expect(casesClientMock.cases.bulkCreate).toHaveBeenCalledTimes(1);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(2);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-4',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('attach the alerts correctly when attaching the alerts fail', async () => {
      casesClientMock.attachments.bulkCreate.mockRejectedValueOnce(
        new CaseError('attaching alerts: bulkCreate error')
      );

      await expect(() =>
        connectorExecutor.execute({
          ...params,
          reopenClosedCases: false,
        })
      ).rejects.toThrowErrorMatchingInlineSnapshot(`"attaching alerts: bulkCreate error"`);

      resetCounters();

      // retry
      await connectorExecutor.execute({
        ...params,
        reopenClosedCases: false,
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(6);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(4, {
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['alert-id-0', 'alert-id-2'],
            metadata: {
              index: ['alert-index-0', 'alert-index-2'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(5, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['alert-id-1'],
            metadata: {
              index: ['alert-index-1'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(3, {
        caseId: 'mock-id-3',
        attachments: [
          {
            attachmentId: ['alert-id-3'],
            metadata: {
              index: ['alert-index-3'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(6, {
        caseId: 'mock-id-3',
        attachments: [
          {
            attachmentId: ['alert-id-3'],
            metadata: {
              index: ['alert-index-3'],
              rule: {
                id: 'rule-test-id',
                name: 'Test rule',
              },
            },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });
  });

  describe('Logging', () => {
    it('logs a warning when parsing the time window results to error', async () => {
      mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
      dateMathMock.parse.mockImplementation(() => undefined);

      await connectorExecutor.execute({
        ...params,
        timeWindow: 'invalid',
      });

      expect(mockLogger.warn).toHaveBeenCalledWith(
        '[CasesConnector][CasesConnectorExecutor][isTimeWindowPassed] Parsing time window error. Parsing value: "invalid"',
        { labels: {}, tags: ['cases-connector', 'rule:rule-test-id'] }
      );
    });

    it('logs a warning when the last updated date of the oracle record is not valid', async () => {
      mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], updatedAt: 'invalid' }]);

      await connectorExecutor.execute(params);

      expect(mockLogger.warn).toHaveBeenCalledWith(
        '[CasesConnector][CasesConnectorExecutor][isTimeWindowPassed] Timestamp "invalid" is not a valid date',
        { labels: {}, tags: ['cases-connector', 'rule:rule-test-id'] }
      );
    });
  });

  describe('Circuit breakers', () => {
    describe('user defined', () => {
      it('generates the oracle keys correctly when the total cases to be open is more than maximumCasesToOpen', async () => {
        await connectorExecutor.execute({
          ...params,
          maximumCasesToOpen: 1,
        });

        expect(mockGetRecordId).toHaveBeenCalledTimes(1);
        expect(mockGetRecordId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
        });
      });

      it('generates the case ids correctly when the total cases to be open is more than maximumCasesToOpen', async () => {
        await connectorExecutor.execute({
          ...params,
          maximumCasesToOpen: 1,
        });

        expect(mockGetCaseId).toHaveBeenCalledTimes(1);
        expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
          counter: 1,
        });
      });

      it('attach all alerts to the same case when the grouping generates more than maximumCasesToOpen', async () => {
        await connectorExecutor.execute({
          ...params,
          maximumCasesToOpen: 1,
        });

        expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
        expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
          caseId: 'mock-id-1',
          attachments: [
            {
              attachmentId: ['alert-id-0', 'alert-id-2', 'alert-id-1', 'alert-id-3'],
              metadata: {
                index: ['alert-index-0', 'alert-index-2', 'alert-index-1', 'alert-index-3'],
                rule: { id: 'rule-test-id', name: 'Test rule' },
              },
              owner: 'securitySolution',
              type: 'security.alert',
            },
          ],
        });
      });

      it('logs correctly', async () => {
        await connectorExecutor.execute({
          ...params,
          maximumCasesToOpen: 1,
        });

        expect(mockLogger.warn).toHaveBeenCalledWith(
          `[CasesConnector][CasesConnectorExecutor][applyCircuitBreakers] Circuit breaker: Grouping definition would create more (3) than the maximum number of allowed cases (1). Falling back to one case.`,
          { labels: {}, tags: ['cases-connector', 'rule:rule-test-id'] }
        );
      });
    });

    describe('effective maximum', () => {
      const allAlerts = Array.from({ length: MAX_OPEN_CASES_DEFAULT_MAXIMUM + 1 }).map(
        (_, index) => ({
          _id: `alert-id-${index}`,
          _index: `alert-index-${index}`,
          'host.name': `host-${index}`,
        })
      );

      it('generates the oracle keys correctly when the total cases to be open is more than the effective maximum', async () => {
        await connectorExecutor.execute({
          ...params,
          alerts: allAlerts,
          groupingBy: ['host.name'],
          maximumCasesToOpen: MAX_OPEN_CASES_DEFAULT_MAXIMUM,
        });

        expect(mockGetRecordId).toHaveBeenCalledTimes(1);
        expect(mockGetRecordId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
        });
      });

      it('generates the case ids correctly when the total cases to be open is more than the effective maximum', async () => {
        await connectorExecutor.execute({
          ...params,
          alerts: allAlerts,
          groupingBy: ['host.name'],
          maximumCasesToOpen: MAX_OPEN_CASES_DEFAULT_MAXIMUM,
        });

        expect(mockGetCaseId).toHaveBeenCalledTimes(1);
        expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
          ruleId: rule.id,
          grouping: {},
          owner,
          spaceId: 'default',
          counter: 1,
        });
      });

      it('attach all alerts to the same case when the grouping generates more than the effective maximum', async () => {
        await connectorExecutor.execute({
          ...params,
          alerts: allAlerts,
          groupingBy: ['host.name'],
          maximumCasesToOpen: MAX_OPEN_CASES_DEFAULT_MAXIMUM,
        });

        expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
        expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
          caseId: 'mock-id-1',
          attachments: [
            {
              attachmentId: allAlerts.map((alert) => alert._id),
              metadata: {
                index: allAlerts.map((alert) => alert._index),
                rule: {
                  id: 'rule-test-id',
                  name: 'Test rule',
                },
              },
              owner: 'securitySolution',
              type: 'security.alert',
            },
          ],
        });
      });

      it('logs correctly', async () => {
        await connectorExecutor.execute({
          ...params,
          alerts: allAlerts,
          groupingBy: ['host.name'],
          maximumCasesToOpen: MAX_OPEN_CASES_DEFAULT_MAXIMUM,
        });

        expect(mockLogger.warn).toHaveBeenCalledWith(
          `[CasesConnector][CasesConnectorExecutor][applyCircuitBreakers] Circuit breaker: Grouping definition would create more (21) than the maximum number of allowed cases (20). Falling back to one case.`,
          { labels: {}, tags: ['cases-connector', 'rule:rule-test-id'] }
        );
      });
    });
  });

  describe('Sequence of executions with missing oracle or cases', () => {
    const missingDataParams = {
      ...params,
      alerts: [
        {
          _id: 'test-id',
          _index: 'test-index',
          foo: 'bar',
        },
      ],
      groupingBy: ['foo'],
    };

    it('oracle counter increases but some cases are missing', async () => {
      mockGetRecordId.mockReturnValue(oracleRecords[0].id);
      mockBulkGetRecords
        .mockResolvedValueOnce([oracleRecords[0]])
        .mockResolvedValueOnce([{ ...oracleRecords[0], counter: 2 }])
        .mockResolvedValueOnce([{ ...oracleRecords[0], counter: 3 }]);

      mockGetCaseId
        .mockReturnValueOnce('mock-id-1')
        .mockReturnValueOnce('mock-id-2')
        .mockReturnValueOnce('mock-id-3');

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [cases[0]],
          errors: [],
        })
        .mockResolvedValueOnce({
          cases: [],
          errors: [
            {
              error: 'Not found',
              message: 'Not found',
              status: 404,
              caseId: cases[1].id,
            },
          ],
        })
        .mockResolvedValueOnce({
          cases: [cases[2]],
          errors: [],
        });

      casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[1]] });

      await connectorExecutor.execute(missingDataParams);
      await connectorExecutor.execute(missingDataParams);
      await connectorExecutor.execute(missingDataParams);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(3);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(3, {
        caseId: 'mock-id-3',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('oracle record is missing but some cases exists', async () => {
      mockGetRecordId.mockReturnValue(oracleRecords[0].id);
      mockBulkGetRecords
        .mockResolvedValueOnce([
          {
            id: oracleRecords[0].id,
            type: CASE_RULES_SAVED_OBJECT,
            message: 'Not found',
            statusCode: 404,
            error: 'Not found',
          },
        ])
        .mockResolvedValueOnce([oracleRecords[0]])
        .mockResolvedValueOnce([{ ...oracleRecords[0], counter: 2 }]);

      mockBulkCreateRecords.mockResolvedValue([oracleRecords[0]]);

      mockGetCaseId
        .mockReturnValueOnce('mock-id-1')
        .mockReturnValueOnce('mock-id-2')
        .mockReturnValueOnce('mock-id-3');

      casesClientMock.cases.bulkGet
        .mockResolvedValueOnce({
          cases: [],
          errors: [
            {
              error: 'Not found',
              message: 'Not found',
              status: 404,
              caseId: cases[0].id,
            },
          ],
        })
        .mockResolvedValueOnce({
          cases: [cases[1]],
          errors: [],
        })
        .mockResolvedValueOnce({
          cases: [],
          errors: [
            {
              error: 'Not found',
              message: 'Not found',
              status: 404,
              caseId: cases[2].id,
            },
          ],
        });

      casesClientMock.cases.bulkCreate
        .mockResolvedValueOnce({ cases: [cases[0]] })
        .mockResolvedValueOnce({ cases: [cases[2]] });

      await connectorExecutor.execute(missingDataParams);
      await connectorExecutor.execute(missingDataParams);
      await connectorExecutor.execute(missingDataParams);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(3);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(2, {
        caseId: 'mock-id-2',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(3, {
        caseId: 'mock-id-3',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });

    it('increase oracle counter but is missing', async () => {
      const nonFoundRecord = {
        id: oracleRecords[0].id,
        type: CASE_RULES_SAVED_OBJECT,
        message: 'Not found',
        statusCode: 404,
        error: 'Not found',
      };

      dateMathMock.parse
        // time window has passed. should increase the counter
        .mockImplementationOnce(() => moment('2023-11-10T10:23:42.769Z'))
        // time window has not passed. counter should not be increased
        .mockImplementationOnce(() => moment('2023-10-09T10:23:42.769Z'));

      mockGetRecordId.mockReturnValue(oracleRecords[0].id);
      mockBulkGetRecords
        .mockResolvedValueOnce([oracleRecords[0]])
        .mockResolvedValueOnce([nonFoundRecord]);

      mockBulkCreateRecords.mockResolvedValueOnce(oracleRecords[0]);
      mockBulkUpdateRecord.mockResolvedValueOnce(nonFoundRecord);

      mockGetCaseId.mockReturnValueOnce('mock-id-1');

      casesClientMock.cases.bulkGet.mockResolvedValue({
        cases: [cases[0]],
        errors: [],
      });

      await connectorExecutor.execute(missingDataParams);
      await connectorExecutor.execute(missingDataParams);

      expect(mockBulkUpdateRecord).toHaveBeenCalledTimes(1);
      expect(mockBulkUpdateRecord).toHaveBeenCalledWith([
        { payload: { counter: 2 }, recordId: 'so-oracle-record-0', version: 'so-version-0' },
      ]);

      expect(mockBulkCreateRecords).toHaveBeenCalledTimes(1);
      expect(mockBulkCreateRecords).toHaveBeenCalledWith([
        {
          payload: {
            grouping: {
              foo: 'bar',
            },
            rules: [
              {
                id: 'rule-test-id',
              },
            ],
          },
          recordId: 'so-oracle-record-0',
        },
      ]);

      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
      expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledWith({
        caseId: 'mock-id-1',
        attachments: [
          {
            attachmentId: ['test-id'],
            metadata: { index: ['test-index'], rule: { id: 'rule-test-id', name: 'Test rule' } },
            owner: 'securitySolution',
            type: 'security.alert',
          },
        ],
      });
    });
  });

  describe('With predefined grouping via `groupedAlerts`', () => {
    const paramsWithGroupedAlerts: CasesConnectorRunParams = {
      alerts,
      groupedAlerts,
      groupingBy,
      owner,
      rule,
      timeWindow,
      source: 'attack',
      reopenClosedCases,
      maximumCasesToOpen: 5,
      templateId: null,
      templateVersion: null,
      autoPushCase: null,
    };

    describe('run', () => {
      describe('Initial state', () => {
        beforeEach(() => {
          mockBulkGetRecords.mockResolvedValue([
            {
              id: groupedAlertsWithOracleKey[0].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
            {
              id: groupedAlertsWithOracleKey[1].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
            {
              id: groupedAlertsWithOracleKey[2].oracleKey,
              type: CASE_RULES_SAVED_OBJECT,
              message: 'Not found',
              statusCode: 404,
              error: 'Not found',
            },
          ]);

          mockBulkCreateRecords.mockResolvedValue([
            oracleRecords[0],
            oracleRecords[1],
            createdOracleRecord,
          ]);

          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-2',
              },
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-3',
              },
            ],
          });

          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases });
        });

        it('attach the alerts correctly when the rule runs for the first time', async () => {
          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expect(mockBulkCreateRecords).toHaveBeenCalledTimes(1);
          expect(mockBulkCreateRecords).toHaveBeenCalledWith([
            expect.objectContaining({
              payload: expect.objectContaining({ grouping: { field_name_1: 'field_value_1' } }),
            }),
            expect.objectContaining({
              payload: expect.objectContaining({ grouping: { field_name_2: 'field_value_2' } }),
            }),
            expect.objectContaining({
              payload: expect.objectContaining({ grouping: { field_name_1: 'field_value_3' } }),
            }),
          ]);

          expect(casesClientMock.cases.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.cases.bulkCreate.mock.calls).toMatchInlineSnapshot(`
            Array [
              Array [
                Object {
                  "cases": Array [
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`field_name_1: field_value_1\`.",
                      "id": "mock-id-1",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "field_name_1",
                        "field_name_1:field_value_1",
                        "rule",
                        "test",
                      ],
                      "title": "custom-title",
                    },
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`field_name_2: field_value_2\`.",
                      "id": "mock-id-2",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "field_name_2",
                        "field_name_2:field_value_2",
                        "rule",
                        "test",
                      ],
                      "title": "Test rule - Grouping by field_value_2 (Auto-created)",
                    },
                    Object {
                      "connector": Object {
                        "fields": null,
                        "id": "none",
                        "name": "none",
                        "type": ".none",
                      },
                      "customFields": Array [],
                      "description": "This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`field_name_1: field_value_3\`.",
                      "id": "mock-id-3",
                      "owner": "cases",
                      "settings": Object {
                        "extractObservables": false,
                        "syncAlerts": false,
                      },
                      "tags": Array [
                        "auto-generated",
                        "rule:rule-test-id",
                        "field_name_1",
                        "field_name_1:field_value_3",
                        "rule",
                        "test",
                      ],
                      "title": "Test rule - Grouping by field_value_3 (Auto-created)",
                    },
                  ],
                },
                Object {
                  "extractObservablesSourceByCaseId": Map {
                    "mock-id-1" => "space_default",
                    "mock-id-2" => "space_default",
                    "mock-id-3" => "space_default",
                  },
                  "relaxRequiredFields": true,
                },
              ],
            ]
          `);

          expectCasesToHaveTheCorrectAlertsAttachedWithPredefinedGrouping(casesClientMock);
        });
      });

      describe('Oracle records', () => {
        it('generates the oracle keys correctly with predefined grouping by field', async () => {
          await connectorExecutor.execute({
            ...paramsWithGroupedAlerts,
            groupingBy: ['host.name'],
          });

          expect(mockGetRecordId).toHaveBeenCalledTimes(3);

          expect(mockGetRecordId).toHaveBeenNthCalledWith(1, {
            ruleId: rule.id,
            grouping: { field_name_1: 'field_value_1' },
            owner,
            spaceId: 'default',
          });

          expect(mockGetRecordId).toHaveBeenNthCalledWith(2, {
            ruleId: rule.id,
            grouping: { field_name_2: 'field_value_2' },
            owner,
            spaceId: 'default',
          });

          expect(mockGetRecordId).toHaveBeenNthCalledWith(3, {
            ruleId: rule.id,
            grouping: { field_name_1: 'field_value_3' },
            owner,
            spaceId: 'default',
          });
        });
      });

      describe('Cases', () => {
        it('generates the case ids correctly', async () => {
          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expect(mockGetCaseId).toHaveBeenCalledTimes(3);

          expect(mockGetCaseId).toHaveBeenNthCalledWith(1, {
            ruleId: rule.id,
            grouping: { field_name_1: 'field_value_1' },
            owner,
            spaceId: 'default',
            counter: 1,
          });
          expect(mockGetCaseId).toHaveBeenNthCalledWith(2, {
            ruleId: rule.id,
            grouping: { field_name_2: 'field_value_2' },
            owner,
            spaceId: 'default',
            counter: 1,
          });
          expect(mockGetCaseId).toHaveBeenNthCalledWith(3, {
            ruleId: rule.id,
            grouping: { field_name_1: 'field_value_3' },
            owner,
            spaceId: 'default',
            counter: 1,
          });
        });

        it('converts grouping values in the description correctly', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute(paramsWithGroupedAlerts);

          const description =
            casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].description;

          expect(description).toMatchInlineSnapshot(
            `"This case was created by the rule ['Test rule'](https://example.com/rules/rule-test-id). The assigned alerts are grouped by \`field_name_1: field_value_1\`."`
          );
        });

        it('adds predefined title', async () => {
          mockBulkGetRecords.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute(paramsWithGroupedAlerts);
          const title = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].title;

          expect(title).toMatchInlineSnapshot(`"custom-title"`);
        });

        it('converts grouping values in tags correctly', async () => {
          mockBulkGetRecords.mockResolvedValue([oracleRecords[0]]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({ cases: [cases[0]] });
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [],
            errors: [
              {
                error: 'Not found',
                message: 'Not found',
                status: 404,
                caseId: 'mock-id-1',
              },
            ],
          });

          await connectorExecutor.execute({
            ...paramsWithGroupedAlerts,
            alerts: [
              {
                _id: 'test-id',
                _index: 'test-index',
                foo: ['bar', 1, true, {}],
                bar: { foo: 'test' },
                baz: 'my value',
              },
            ],
            groupingBy: ['foo', 'bar', 'baz'],
          });

          const tags = casesClientMock.cases.bulkCreate.mock.calls[0][0].cases[0].tags;

          expect(tags).toEqual([
            'auto-generated',
            'rule:rule-test-id',
            'field_name_1',
            'field_name_1:field_value_1',
            'rule',
            'test',
          ]);
        });
      });

      describe('Alerts', () => {
        it('attach the alerts to the correct cases correctly', async () => {
          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expectCasesToHaveTheCorrectAlertsAttachedWithPredefinedGrouping(casesClientMock);
        });

        it('attaches grouped comments using unified shape when attachments feature flag is enabled', async () => {
          const connectorExecutorWithFlagOn = new CasesConnectorExecutor({
            logger: mockLogger,
            casesOracleService: new CasesOracleServiceMock(),
            casesService: new CasesServiceMock(),
            casesClient: casesClientMock,
            actionsClient,
            spaceId: 'default',
          });

          await connectorExecutorWithFlagOn.execute(paramsWithGroupedAlerts);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(3);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
              caseId: 'mock-id-1',
              attachments: expect.arrayContaining([
                expect.objectContaining({
                  type: 'comment',
                  data: { content: 'comment-1' },
                  owner: 'securitySolution',
                }),
              ]),
            })
          );
        });

        it('attaches alerts to reopened cases', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          casesClientMock.cases.bulkUpdate.mockResolvedValue([
            {
              ...cases[0],
              status: CaseStatuses.open,
            },
          ]);

          await connectorExecutor.execute({
            ...paramsWithGroupedAlerts,
            reopenClosedCases: true,
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-1',
            attachments: [
              {
                data: { content: 'comment-1' },
                owner: 'securitySolution',
                type: 'comment',
              },
              {
                attachmentId: ['alert-id-1', 'alert-id-2'],
                metadata: {
                  index: ['alert-index-1', 'alert-index-1'],
                  rule: { id: null, name: null },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });

        it('attaches alerts to new created cases if they were closed', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], status: CaseStatuses.closed }],
            errors: [],
          });

          mockBulkUpdateRecord.mockResolvedValue([{ ...oracleRecords[0], counter: 2 }]);
          casesClientMock.cases.bulkCreate.mockResolvedValue({
            cases: [{ ...cases[0], id: 'mock-id-4' }],
          });

          await connectorExecutor.execute({
            ...paramsWithGroupedAlerts,
            reopenClosedCases: false,
          });

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
          expect(casesClientMock.attachments.bulkCreate).toHaveBeenNthCalledWith(1, {
            caseId: 'mock-id-4',
            attachments: [
              {
                attachmentId: ['alert-id-1', 'alert-id-2'],
                metadata: {
                  index: ['alert-index-1', 'alert-index-1'],
                  rule: { id: null, name: null },
                },
                owner: 'securitySolution',
                type: 'security.alert',
              },
            ],
          });
        });

        it('does not attach alerts to cases that have surpass the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [{ ...cases[0], totalAlerts: MAX_ALERTS_PER_CASE }],
            errors: [],
          });

          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(0);
          expect(mockLogger.warn).toHaveBeenCalledWith(
            'Cases with ids "mock-id-1" contain more than 1000 alerts. The new alerts will not be attached to the cases. Total new alerts: 1',
            { tags: ['cases-connector', 'rule:rule-test-id'], labels: {} }
          );
        });

        it('does not attach alerts to cases when attaching the new alerts will surpass the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [
              {
                ...cases[0],
                totalAlerts: MAX_ALERTS_PER_CASE - groupedAlertsWithOracleKey[0].alerts.length + 1,
              },
            ],
            errors: [],
          });

          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(0);
          expect(mockLogger.warn).toHaveBeenCalledWith(
            'Cases with ids "mock-id-1" contain more than 1000 alerts. The new alerts will not be attached to the cases. Total new alerts: 1',
            { tags: ['cases-connector', 'rule:rule-test-id'], labels: {} }
          );
        });

        it('attach alerts to cases when attaching the new alerts will be equal to the limit', async () => {
          casesClientMock.cases.bulkGet.mockResolvedValue({
            cases: [
              {
                ...cases[0],
                totalAlerts: MAX_ALERTS_PER_CASE - groupedAlertsWithOracleKey[0].alerts.length,
              },
            ],
            errors: [],
          });

          await connectorExecutor.execute(paramsWithGroupedAlerts);

          expect(casesClientMock.attachments.bulkCreate).toHaveBeenCalledTimes(1);
        });
      });
    });
  });
});
