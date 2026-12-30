/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { estypes } from '@elastic/elasticsearch';
import type { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { JOB_STATUS } from '@kbn/reporting-common';
import type { ReportDocument } from '@kbn/reporting-common/types';
import { createMockConfigSchema } from '@kbn/reporting-mocks-server';
import { Report, ReportingStore, SavedReport } from '.';
import type { ReportingCore } from '../..';
import { createMockReportingCore } from '../../test_helpers';
import { IncompleteSearchError } from './incomplete_search_error';

describe('ReportingStore', () => {
  const mockLogger = loggingSystemMock.createLogger();
  let mockCore: ReportingCore;
  let mockEsClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;

  beforeEach(async () => {
    const reportingConfig = {
      index: '.reporting-test',
      queue: { indexInterval: 'week' },
      statefulSettings: { enabled: true },
    };
    mockCore = await createMockReportingCore(createMockConfigSchema(reportingConfig));
    mockEsClient = (await mockCore.getEsClient()).asInternalUser as typeof mockEsClient;

    mockEsClient.indices.create.mockResponse({} as any);
    mockEsClient.indices.exists.mockResponse({} as any);
    mockEsClient.indices.refresh.mockResponse({} as any);
    mockEsClient.get.mockResponse({} as any);
    mockEsClient.index.mockResponse({ _id: 'stub-id', _index: 'stub-index' } as any);
    mockEsClient.update.mockResponse({} as any);
  });

  describe('addReport', () => {
    it('returns Report object', async () => {
      const store = new ReportingStore(mockCore, mockLogger);
      const mockReport = new Report({
        _index: '.reporting-mock',
        attempts: 0,
        created_by: 'username1',
        jobtype: 'unknowntype',
        status: 'pending',
        payload: {},
        meta: {},
      } as any);
      await expect(store.addReport(mockReport)).resolves.toMatchObject({
        _primary_term: undefined,
        _seq_no: undefined,
        attempts: 0,
        completed_at: undefined,
        created_by: 'username1',
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
        status: 'pending',
      });
    });

    it('uses report status if set', async () => {
      const store = new ReportingStore(mockCore, mockLogger);
      const mockReport = new Report({
        _index: '.reporting-mock',
        attempts: 0,
        created_by: 'username1',
        jobtype: 'unknowntype',
        status: 'processing',
        payload: {},
        meta: {},
      } as any);
      await expect(store.addReport(mockReport)).resolves.toMatchObject({
        _primary_term: undefined,
        _seq_no: undefined,
        attempts: 0,
        completed_at: undefined,
        created_by: 'username1',
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
        status: 'processing',
      });
    });

    it('defaults to pending status if not set', async () => {
      const store = new ReportingStore(mockCore, mockLogger);
      const mockReport = new Report({
        _index: '.reporting-mock',
        attempts: 0,
        created_by: 'username1',
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
      } as any);
      await expect(store.addReport(mockReport)).resolves.toMatchObject({
        _primary_term: undefined,
        _seq_no: undefined,
        attempts: 0,
        completed_at: undefined,
        created_by: 'username1',
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
        status: 'pending',
      });
    });

    it('throws if options has invalid indexInterval', async () => {
      const reportingConfig = {
        index: '.reporting-test',
        queue: { indexInterval: 'centurially' },
        statefulSettings: { enabled: true },
      };
      mockCore = await createMockReportingCore(createMockConfigSchema(reportingConfig));

      const store = new ReportingStore(mockCore, mockLogger);
      const mockReport = new Report({
        _index: '.reporting-errortest',
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
      } as any);
      await expect(store.addReport(mockReport)).rejects.toMatchInlineSnapshot(
        `[Error: Report object from ES has missing fields!]`
      );
    });

    it('allows username string to be `false`', async () => {
      // setup
      mockEsClient.indices.exists.mockResponse(false);
      // will be triggered but ignored
      mockEsClient.indices.create.mockRejectedValue(new Error('resource_already_exists_exception'));

      const store = new ReportingStore(mockCore, mockLogger);
      const mockReport = new Report({
        _index: '.reporting-unsecured',
        attempts: 0,
        created_by: false,
        jobtype: 'unknowntype',
        payload: {},
        meta: {},
        status: 'pending',
      } as any);
      await expect(store.addReport(mockReport)).resolves.toMatchObject({
        _primary_term: undefined,
        _seq_no: undefined,
        attempts: 0,
        created_by: false,
        jobtype: 'unknowntype',
        meta: {},
        payload: {},
        status: 'pending',
      });
    });
  });

  it('findReport gets a report from ES and returns a SavedReport object', async () => {
    // setup
    const mockReport: ReportDocument = {
      _id: '1234-foo-78',
      _index: '.reporting-test-17409',
      _primary_term: 1234,
      _seq_no: 5678,
      _source: {
        kibana_name: 'test',
        kibana_id: 'test123',
        migration_version: 'X.0.0',
        created_at: 'some time',
        created_by: 'some security person',
        created_by_id: ['u_profile_0', 'realm:["native","default_native","some security person"]'],
        created_by_api_key_id: 'key1',
        jobtype: 'csv_searchsource',
        status: JOB_STATUS.PENDING,
        meta: { testMeta: 'meta' } as any,
        payload: { testPayload: 'payload' } as any,
        attempts: 0,
        max_attempts: 1,
        timeout: 30000,
        output: null,
        metrics: {
          png: {
            cpu: 0.02,
            cpuInPercentage: 2,
            memory: 1024 * 1024,
            memoryInMegabytes: 1,
          },
        },
      },
    };
    mockEsClient.get.mockResponse(mockReport as any);
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new Report({
      ...mockReport,
      ...mockReport._source,
    });

    expect(await store.findReportFromTask(report.toReportTaskJSON())).toMatchInlineSnapshot(`
      SavedReport {
        "_id": "1234-foo-78",
        "_index": ".reporting-test-17409",
        "_primary_term": 1234,
        "_seq_no": 5678,
        "attempts": 0,
        "completed_at": undefined,
        "created_at": "some time",
        "created_by": "some security person",
        "created_by_api_key_id": "key1",
        "created_by_id": Array [
          "u_profile_0",
          "realm:[\\"native\\",\\"default_native\\",\\"some security person\\"]",
        ],
        "error": undefined,
        "execution_time_ms": undefined,
        "jobtype": "csv_searchsource",
        "kibana_id": undefined,
        "kibana_name": undefined,
        "max_attempts": 1,
        "meta": Object {
          "testMeta": "meta",
        },
        "metrics": Object {
          "png": Object {
            "cpu": 0.02,
            "cpuInPercentage": 2,
            "memory": 1048576,
            "memoryInMegabytes": 1,
          },
        },
        "migration_version": "7.14.0",
        "output": null,
        "payload": Object {
          "testPayload": "payload",
        },
        "process_expiration": undefined,
        "queue_time_ms": undefined,
        "scheduled_report_id": undefined,
        "space_id": undefined,
        "started_at": undefined,
        "status": "pending",
        "timeout": 30000,
      }
    `);
  });

  it('setReportClaimed sets the status of a saved report to processing', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'id-of-processing',
      _index: '.reporting-test-index-12345',
      _seq_no: 42,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'ABC',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportClaimed(report, { testDoc: 'test' } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;

    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;
    expect(response.migration_version).toBe(`7.14.0`);
    expect(response.status).toBe(`processing`);
    expect(updateCall.if_seq_no).toBe(42);
    expect(updateCall.if_primary_term).toBe(10002);
  });

  it('setReportFailed sets the status of a saved report to failed', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'id-of-failure',
      _index: '.reporting-test-index-12345',
      _seq_no: 43,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'BCD',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportFailed(report, { errors: 'yes' } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;
    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;
    expect(response.migration_version).toBe(`7.14.0`);
    expect(response.status).toBe(`failed`);
    expect(updateCall.if_seq_no).toBe(43);
    expect(updateCall.if_primary_term).toBe(10002);
  });

  it('setReportError sets the if_seq_no, if_primary_term & migration_version of a saved report', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'id-of-failure',
      _index: '.reporting-test-index-12345',
      _seq_no: 43,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'BCD',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportError(report, { errors: 'yes' } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;
    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;
    expect(response.migration_version).toBe(`7.14.0`);
    expect(updateCall.if_seq_no).toBe(43);
    expect(updateCall.if_primary_term).toBe(10002);
  });

  it('setReportError clears the process expiration, as the attempt recorded how it ended', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'id-of-failure',
      _index: '.reporting-test-index-12345',
      _seq_no: 43,
      _primary_term: 10002,
      jobtype: 'test-report',
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'BCD',
        version: '7.14.0',
      },
      process_expiration: '2026-11-17T12:04:00.000Z',
    });

    await store.setReportError(report, { output: null, error: new Error('attempt failed') });

    const [[updateCall]] = mockEsClient.update.mock.calls;
    expect((updateCall as estypes.UpdateRequest).doc).toEqual(
      expect.objectContaining({ process_expiration: null })
    );
  });

  describe('findInterruptedScheduledReport', () => {
    const runAt = new Date('2026-11-17T12:00:00.000Z');

    it('finds the report that a run of the same scheduled occurrence left processing', async () => {
      mockEsClient.search.mockResponse({
        hits: {
          hits: [
            {
              _id: 'interrupted-report-id',
              _index: '.ds-.kibana-reporting-2026.11.17-000001',
              _seq_no: 7,
              _primary_term: 2,
              _source: {
                jobtype: 'PNGV2',
                payload: { title: 'test report', objectType: 'dashboard' },
                status: JOB_STATUS.PROCESSING,
                attempts: 1,
                created_at: runAt.toISOString(),
                scheduled_report_id: 'scheduled-report-id',
              },
            },
          ],
        },
      } as estypes.SearchResponse<ReportDocument['_source']>);
      const store = new ReportingStore(mockCore, mockLogger);

      const report = await store.findInterruptedScheduledReport({
        scheduledReportId: 'scheduled-report-id',
        runAt,
      });

      expect(report).toBeInstanceOf(SavedReport);
      expect(report).toMatchObject({
        _id: 'interrupted-report-id',
        _index: '.ds-.kibana-reporting-2026.11.17-000001',
        _seq_no: 7,
        _primary_term: 2,
        jobtype: 'PNGV2',
        status: JOB_STATUS.PROCESSING,
        scheduled_report_id: 'scheduled-report-id',
      });
      expect(mockEsClient.search).toHaveBeenCalledWith({
        index: '.kibana-reporting*',
        size: 1,
        seq_no_primary_term: true,
        query: {
          bool: {
            filter: [
              { term: { scheduled_report_id: 'scheduled-report-id' } },
              { term: { created_at: '2026-11-17T12:00:00.000Z' } },
              { term: { status: 'processing' } },
            ],
          },
        },
      });
    });

    it('is undefined when the run left no report processing', async () => {
      mockEsClient.search.mockResponse({
        hits: { hits: [] },
      } as unknown as estypes.SearchResponse<ReportDocument['_source']>);
      const store = new ReportingStore(mockCore, mockLogger);

      expect(
        await store.findInterruptedScheduledReport({
          scheduledReportId: 'scheduled-report-id',
          runAt,
        })
      ).toBeUndefined();
    });

    describe.each([
      ['a shard is unavailable', { _shards: { total: 2, successful: 1, failed: 1 } }],
      ['the search timed out', { timed_out: true }],
    ])('when %s', (_, incomplete) => {
      const find = async (hits: unknown[]) => {
        mockEsClient.search.mockResponse({
          ...incomplete,
          hits: { hits },
        } as unknown as estypes.SearchResponse<ReportDocument['_source']>);
        return await new ReportingStore(mockCore, mockLogger).findInterruptedScheduledReport({
          scheduledReportId: 'scheduled-report-id',
          runAt,
        });
      };

      it('throws instead of answering that there is no report', async () => {
        await expect(find([])).rejects.toBeInstanceOf(IncompleteSearchError);
      });

      it('still returns a report it did find', async () => {
        const _source = { jobtype: 'PNGV2', payload: {}, status: JOB_STATUS.PROCESSING };
        const hit = { _id: 'found', _index: 'index', _seq_no: 1, _primary_term: 1, _source };
        expect(await find([hit])).toMatchObject({ _id: 'found' });
      });
    });
  });

  it('setReportCompleted sets the status of a saved report to completed', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'vastly-great-report-id',
      _index: '.reporting-test-index-12345',
      _seq_no: 44,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'CDE',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportCompleted(report, { certainly_completed: 'yes' } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;
    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;
    expect(response.migration_version).toBe(`7.14.0`);
    expect(response.status).toBe(`completed`);
    expect(updateCall.if_seq_no).toBe(44);
    expect(updateCall.if_primary_term).toBe(10002);
  });

  it('sets the status of a saved report to completed_with_warnings', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'vastly-great-report-id',
      _index: '.reporting-test-index-12345',
      _seq_no: 45,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'utc',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportCompleted(report, {
      certainly_completed: 'pretty_much',
      output: {
        warnings: [`those pants don't go with that shirt`],
      },
    } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;
    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;

    expect(response.migration_version).toBe(`7.14.0`);
    expect(response.status).toBe(`completed_with_warnings`);
    expect(updateCall.if_seq_no).toBe(45);
    expect(updateCall.if_primary_term).toBe(10002);
    expect(response.output).toMatchInlineSnapshot(`
      Object {
        "warnings": Array [
          "those pants don't go with that shirt",
        ],
      }
    `);
  });

  it('setReportWarning sets the status of a saved report to warning', async () => {
    const store = new ReportingStore(mockCore, mockLogger);
    const report = new SavedReport({
      _id: 'id-of-processing',
      _index: '.reporting-test-index-12345',
      _seq_no: 42,
      _primary_term: 10002,
      jobtype: 'test-report',
      created_by: 'created_by_test_string',
      max_attempts: 50,
      payload: {
        title: 'test report',
        headers: 'rp_test_headers',
        objectType: 'testOt',
        browserTimezone: 'ABC',
        version: '7.14.0',
      },
      timeout: 30000,
    });

    await store.setReportWarning(report, {
      output: { warnings: ['warning1'] },
      warning: 'warning2',
    } as any);

    const [[updateCall]] = mockEsClient.update.mock.calls;

    const response = (updateCall as estypes.UpdateRequest)?.doc as Report;
    expect(response.migration_version).toBe(`7.14.0`);
    expect(response.status).toBe(`completed_with_warnings`);
    expect(response.output).toMatchInlineSnapshot(`
      Object {
        "warnings": Array [
          "warning1",
          "warning2",
        ],
      }
    `);
    expect(updateCall.if_seq_no).toBe(42);
    expect(updateCall.if_primary_term).toBe(10002);
  });

  describe('start', () => {
    class TestReportingStore extends ReportingStore {
      constructor(...args: ConstructorParameters<typeof ReportingStore>) {
        super(...args);
      }
      public createIlmPolicy() {
        return super.createIlmPolicy();
      }
    }

    it('creates an ILM policy for managing reporting indices if there is not already one', async () => {
      mockEsClient.ilm.getLifecycle.mockRejectedValue({ statusCode: 404 });
      mockEsClient.ilm.putLifecycle.mockResponse({} as any);

      const store = new TestReportingStore(mockCore, mockLogger);
      const createIlmPolicySpy = jest.spyOn(store, 'createIlmPolicy');
      await store.start();

      expect(mockEsClient.ilm.getLifecycle).toHaveBeenCalledWith({ name: 'kibana-reporting' });
      expect(mockEsClient.ilm.putLifecycle.mock.calls[0][0]).toMatchInlineSnapshot(`
        Object {
          "name": "kibana-reporting",
          "policy": Object {
            "phases": Object {
              "hot": Object {
                "actions": Object {},
              },
            },
          },
        }
      `);
      expect(createIlmPolicySpy).toHaveBeenCalled();
    });

    it('does not create an ILM policy for managing reporting indices if one already exists', async () => {
      mockEsClient.ilm.getLifecycle.mockResponse({});

      const store = new TestReportingStore(mockCore, mockLogger);
      const createIlmPolicySpy = jest.spyOn(store, 'createIlmPolicy');
      await store.start();

      expect(mockEsClient.ilm.getLifecycle).toHaveBeenCalledWith({ name: 'kibana-reporting' });
      expect(mockEsClient.ilm.putLifecycle).not.toHaveBeenCalled();
      expect(createIlmPolicySpy).toHaveBeenCalled();
    });

    it('does not call ILM APIs in serverless', async () => {
      const reportingConfig = {
        statefulSettings: { enabled: false },
      };
      mockCore = await createMockReportingCore(createMockConfigSchema(reportingConfig));

      const store = new TestReportingStore(mockCore, mockLogger);
      const createIlmPolicySpy = jest.spyOn(store, 'createIlmPolicy');
      await store.start();

      expect(createIlmPolicySpy).not.toHaveBeenCalled();
    });
  });
});
