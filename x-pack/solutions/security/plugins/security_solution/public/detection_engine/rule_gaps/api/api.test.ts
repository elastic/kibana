/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';

import { INTERNAL_ALERTING_BACKFILL_SCHEDULE_API_PATH } from '@kbn/alerting-plugin/common';

import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../common/constants';
import { KibanaServices } from '../../../common/lib/kibana';
import { scheduleRuleRunMock } from '../logic/__mocks__/mock';
import {
  deleteGapAutoFillScheduler,
  getGapAutoFillScheduler,
  scheduleRuleRun,
  patchGapAutoFillScheduler,
  upsertGapAutoFillScheduler,
} from './api';

const mockKibanaServices = KibanaServices.get as jest.Mock;
jest.mock('../../../common/lib/kibana');

const fetchMock = jest.fn();
mockKibanaServices.mockReturnValue({ http: { fetch: fetchMock } });

describe('Detections Rule Gaps API', () => {
  describe('scheduleRuleRun', () => {
    beforeEach(() => {
      fetchMock.mockClear();
      fetchMock.mockResolvedValue(scheduleRuleRunMock);
    });

    test('schedules rule run', async () => {
      const timeRange = { startDate: moment().subtract(1, 'd'), endDate: moment() };
      await scheduleRuleRun({
        ruleIds: ['rule-1'],
        timeRange,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        INTERNAL_ALERTING_BACKFILL_SCHEDULE_API_PATH,
        expect.objectContaining({
          body: `[{"rule_id":"rule-1","ranges":[{"start":"${timeRange.startDate.toISOString()}","end":"${timeRange.endDate.toISOString()}"}]}]`,
          method: 'POST',
        })
      );
    });
  });
  describe('gap auto fill scheduler', () => {
    beforeEach(() => {
      fetchMock.mockClear();
      fetchMock.mockResolvedValue({ id: 'scheduler' });
    });

    test('getGapAutoFillScheduler calls the public Security route', async () => {
      const abortCtrl = new AbortController();
      await getGapAutoFillScheduler({ signal: abortCtrl.signal });

      expect(fetchMock).toHaveBeenCalledWith(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL, {
        method: 'GET',
        version: '2023-10-31',
        signal: abortCtrl.signal,
      });
    });

    test('upsertGapAutoFillScheduler sends the body to the public Security route', async () => {
      await upsertGapAutoFillScheduler({ enabled: true, excluded_reasons: [] });

      expect(fetchMock).toHaveBeenCalledWith(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL, {
        method: 'PUT',
        version: '2023-10-31',
        body: JSON.stringify({ enabled: true, excluded_reasons: [] }),
      });
    });

    test('patchGapAutoFillScheduler sends the body to the public Security route', async () => {
      await patchGapAutoFillScheduler({ enabled: false });

      expect(fetchMock).toHaveBeenCalledWith(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL, {
        method: 'PATCH',
        version: '2023-10-31',
        body: JSON.stringify({ enabled: false }),
      });
    });

    test('deleteGapAutoFillScheduler calls the public Security route', async () => {
      await deleteGapAutoFillScheduler();

      expect(fetchMock).toHaveBeenCalledWith(DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL, {
        method: 'DELETE',
        version: '2023-10-31',
      });
    });
  });
});
