/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import crypto from 'crypto';
import { NEVER } from 'rxjs';

jest.mock('../../shared/get_search_csv_job_params', () => ({
  ...jest.requireActual('../../shared/get_search_csv_job_params'),
  getSearchCsvJobParams: jest.fn(() => ({
    reportType: 'csv_v2',
    decoratedJobParams: {},
  })),
}));

import { getSearchCsvJobParams } from '../../shared/get_search_csv_job_params';
import { getCsvReportParams, getShareMenuItems } from './csv_export_config';
import type { ReportingCSVSharingData } from '../../../types';

describe('csv export config', () => {
  describe('getCsvReportParams', () => {
    it('should return report params that use absolute time, when useAbsoluteTime is true', () => {
      const reportParams = getCsvReportParams({
        sharingData: {
          isTextBased: true,
          locatorParams: [
            {
              id: crypto.randomUUID(),
              version: 'test',
              params: {
                timeRange: {
                  from: 'now-90d/d',
                  to: 'now',
                },
              },
            },
          ],
          getSearchSource: () => ({}),
          columns: [],
          absoluteTimeRange: {
            from: '2021-01-01T00:00:00.000Z',
            to: '2021-01-01T00:00:00.000Z',
          },
          title: 'test',
        },
        useAbsoluteTime: true,
      });

      expect(reportParams).toEqual(
        expect.objectContaining({
          locatorParams: expect.arrayContaining([
            expect.objectContaining({
              params: expect.objectContaining({
                timeRange: {
                  from: '2021-01-01T00:00:00.000Z',
                  to: '2021-01-01T00:00:00.000Z',
                },
              }),
            }),
          ]),
        })
      );
    });

    const makeClassicSharingData = () => {
      const getSearchSource = jest.fn(
        (_args: { addGlobalTimeFilter?: boolean; absoluteTime?: boolean }) => ({})
      ) as jest.MockedFunction<ReportingCSVSharingData['getSearchSource']>;
      const sharingData: ReportingCSVSharingData = {
        isTextBased: false,
        locatorParams: [],
        getSearchSource,
        columns: [],
        title: 'test',
        absoluteTimeRange: undefined,
      };
      return { sharingData, getSearchSource };
    };

    it('classic path: uses csv v2 locator params by default, with absolute time for immediate exports', () => {
      const { sharingData, getSearchSource } = makeClassicSharingData();
      const absoluteTimeRange = {
        from: '2021-01-01T00:00:00.000Z',
        to: '2021-01-02T00:00:00.000Z',
      };
      sharingData.absoluteTimeRange = absoluteTimeRange;
      sharingData.locatorParams = [
        {
          id: crypto.randomUUID(),
          version: 'test',
          params: { timeRange: { from: 'now-90d/d', to: 'now' } },
        },
      ];

      const immediate = getCsvReportParams({ sharingData, useAbsoluteTime: true });
      const scheduled = getCsvReportParams({ sharingData });

      expect(immediate).toEqual({
        reportType: 'csv_v2',
        locatorParams: [
          expect.objectContaining({
            params: expect.objectContaining({ timeRange: absoluteTimeRange }),
          }),
        ],
      });
      expect(scheduled).toEqual({
        reportType: 'csv_v2',
        locatorParams: [
          expect.objectContaining({
            params: expect.objectContaining({ timeRange: { from: 'now-90d/d', to: 'now' } }),
          }),
        ],
      });
      expect(getSearchSource).not.toHaveBeenCalled();
    });

    it('classic path with useCsvV2 false: falls back to the search source of csv_searchsource', () => {
      const { sharingData, getSearchSource } = makeClassicSharingData();
      const reportParams = getCsvReportParams({ sharingData, useCsvV2: false });

      expect(reportParams).toEqual({
        reportType: 'csv_searchsource',
        columns: [],
        searchSource: {},
      });
      expect(getSearchSource).toHaveBeenCalledTimes(1);
    });

    it('ES|QL path: always uses csv v2, even with useCsvV2 false', () => {
      const { sharingData, getSearchSource } = makeClassicSharingData();
      sharingData.isTextBased = true;
      sharingData.locatorParams = [
        { id: 'esql', version: 'test', params: { timeRange: undefined } },
      ];

      expect(getCsvReportParams({ sharingData, useCsvV2: false })).toEqual({
        reportType: 'csv_v2',
        locatorParams: sharingData.locatorParams,
      });
      expect(getSearchSource).not.toHaveBeenCalled();
    });

    it('classic path with useCsvV2 false: uses absolute filter when useAbsoluteTime is true (immediate export)', () => {
      const { sharingData, getSearchSource } = makeClassicSharingData();
      getCsvReportParams({ sharingData, useAbsoluteTime: true, useCsvV2: false });

      expect(getSearchSource).toHaveBeenCalledWith(expect.objectContaining({ absoluteTime: true }));
    });

    it('classic path with useCsvV2 false: keeps locatorParams so the schedule can show the query and open Discover', () => {
      const { sharingData } = makeClassicSharingData();
      const locatorParams = [
        { id: 'DISCOVER_APP_LOCATOR', version: 'test', params: { query: { query: 'a:1' }, timeRange: undefined } },
      ];
      expect(getCsvReportParams({ sharingData: { ...sharingData, locatorParams }, useCsvV2: false })).toEqual(
        expect.objectContaining({ reportType: 'csv_searchsource', locatorParams })
      );
    });

    it('classic path with useCsvV2 false: stores an absolute locator time range only for immediate exports', () => {
      const { sharingData } = makeClassicSharingData();
      const absoluteTimeRange = {
        from: '2021-01-01T00:00:00.000Z',
        to: '2021-01-02T00:00:00.000Z',
      };
      const withRange = {
        ...sharingData,
        absoluteTimeRange,
        locatorParams: [
          {
            id: 'DISCOVER_APP_LOCATOR',
            version: 'test',
            params: { timeRange: { from: 'now-15m', to: 'now' } },
          },
        ],
      };

      const immediate = getCsvReportParams({
        sharingData: withRange,
        useAbsoluteTime: true,
        useCsvV2: false,
      });
      expect(immediate).toEqual(
        expect.objectContaining({
          locatorParams: [
            expect.objectContaining({ params: expect.objectContaining({ timeRange: absoluteTimeRange }) }),
          ],
        })
      );

      const scheduled = getCsvReportParams({ sharingData: withRange, useCsvV2: false });
      expect(scheduled).toEqual(
        expect.objectContaining({
          locatorParams: [
            expect.objectContaining({
              params: expect.objectContaining({ timeRange: { from: 'now-15m', to: 'now' } }),
            }),
          ],
        })
      );
    });

    it('classic path with useCsvV2 false: omits locatorParams when there are none', () => {
      const { sharingData } = makeClassicSharingData();
      expect(getCsvReportParams({ sharingData, useCsvV2: false })).toEqual(
        expect.objectContaining({ locatorParams: undefined })
      );
    });

    it('classic path with useCsvV2 false: uses relative filter when useAbsoluteTime is omitted (scheduled export)', () => {
      const { sharingData, getSearchSource } = makeClassicSharingData();
      // no useAbsoluteTime — this is how schedule creation calls getCsvReportParams
      getCsvReportParams({ sharingData, useCsvV2: false });

      expect(getSearchSource).toHaveBeenCalledWith(
        expect.objectContaining({ absoluteTime: false })
      );
    });
  });

  describe('getShareMenuItems', () => {
    it('uses csv_searchsource for non ES|QL exports when getUseCsvV2 returns false', () => {
      const getSearchSource = jest.fn(() => ({}));
      const sharingData = {
        isTextBased: false,
        locatorParams: [],
        getSearchSource,
        columns: ['message'],
        title: 'test',
      };
      const apiClient = {
        getManagementLink: jest.fn(),
        getReportingPublicJobPath: jest.fn(),
        getDecoratedJobParams: jest.fn((params) => params),
      };
      const build = (getUseCsvV2?: () => boolean) =>
        getShareMenuItems({
          apiClient,
          startServices$: NEVER,
          csvConfig: { maxRows: 0 },
          getUseCsvV2,
        } as unknown as Parameters<typeof getShareMenuItems>[0])({
          objectType: 'search',
          sharingData,
          shareableUrlLocatorParams: undefined,
        } as unknown as Parameters<ReturnType<typeof getShareMenuItems>>[0]);

      (getSearchCsvJobParams as jest.Mock).mockClear();
      build(() => false);
      expect(getSearchCsvJobParams).toHaveBeenCalledWith(
        expect.objectContaining({
          searchModeParams: expect.objectContaining({ reportType: 'csv_searchsource' }),
        })
      );

      (getSearchCsvJobParams as jest.Mock).mockClear();
      build(() => true);
      expect(getSearchCsvJobParams).toHaveBeenCalledWith(
        expect.objectContaining({
          searchModeParams: expect.objectContaining({ reportType: 'csv_v2' }),
        })
      );

      (getSearchCsvJobParams as jest.Mock).mockClear();
      build();
      expect(getSearchCsvJobParams).toHaveBeenCalledWith(
        expect.objectContaining({
          searchModeParams: expect.objectContaining({ reportType: 'csv_v2' }),
        })
      );
    });

    describe('generateReportingJobCSV', () => {
      it('invokes getSearchModeParams with useAbsoluteTime set to true', () => {
        const absoluteTimeRange = {
          from: '2021-01-01T00:00:00.000Z',
          to: '2021-01-02T00:00:00.000Z',
        };
        const sharingData = {
          isTextBased: true,
          locatorParams: [
            {
              id: crypto.randomUUID(),
              version: 'test',
              params: {
                timeRange: { from: 'now-90d/d', to: 'now' },
              },
            },
          ],
          getSearchSource: jest.fn(),
          columns: [],
          absoluteTimeRange,
          title: 'test',
        };

        const apiClient = {
          createReportingShareJob: jest.fn(() => new Promise(() => {})),
          getManagementLink: jest.fn(),
          getReportingPublicJobPath: jest.fn(),
          getDecoratedJobParams: jest.fn((params) => params),
        };

        const shareMenu = getShareMenuItems({
          apiClient,
          startServices$: NEVER,
          csvConfig: { maxRows: 0 },
          isServerless: false,
        } as unknown as Parameters<typeof getShareMenuItems>[0])({
          objectType: 'search',
          sharingData,
          shareableUrlLocatorParams: undefined,
        } as unknown as Parameters<ReturnType<typeof getShareMenuItems>>[0]);

        (getSearchCsvJobParams as jest.Mock).mockClear();

        // attempt to generate the asset export
        void shareMenu.generateAssetExport({
          intl: { formatMessage: jest.fn() },
        } as unknown as Parameters<typeof shareMenu.generateAssetExport>[0]);

        expect(getSearchCsvJobParams).toHaveBeenCalledWith(
          expect.objectContaining({
            searchModeParams: {
              reportType: 'csv_v2',
              locatorParams: [
                expect.objectContaining({
                  params: expect.objectContaining({
                    timeRange: absoluteTimeRange,
                  }),
                }),
              ],
            },
          })
        );
      });
    });
  });
});
