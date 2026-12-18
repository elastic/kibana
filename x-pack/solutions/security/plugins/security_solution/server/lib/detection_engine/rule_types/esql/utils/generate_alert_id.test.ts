/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { generateAlertId } from './generate_alert_id';
import type { estypes } from '@elastic/elasticsearch';
import type { SignalSource } from '../../types';
import type { CompleteRule, EsqlRuleParams } from '../../../rule_schema';
import moment from 'moment';
import { cloneDeep } from 'lodash';

const mockEvent: estypes.SearchHit<SignalSource> = {
  _id: 'test_id',
  _version: 2,
  _index: 'test_index',
  _source: {
    'agent.name': 'test-0',
  },
};

const mockRule = {
  alertId: 'test_alert_id',
  ruleParams: {
    query: 'from auditbeat*',
  },
} as CompleteRule<EsqlRuleParams>;

describe('generateAlertId', () => {
  describe('aggregating query', () => {
    const aggIdParams = {
      event: mockEvent,
      spaceId: 'default',
      completeRule: mockRule,
      tuple: {
        to: moment('2010-10-20 04:43:12'),
        from: moment('2010-10-20 04:10:12'),
        maxSignals: 100,
      },
      isRuleAggregating: true,
      index: 10,
    };

    const id = generateAlertId(aggIdParams);
    let modifiedIdParams: Parameters<typeof generateAlertId>['0'];

    beforeEach(() => {
      modifiedIdParams = cloneDeep(aggIdParams);
    });

    it('creates id dependant on time range tuple', () => {
      modifiedIdParams.tuple.from = moment('2010-10-20 04:20:12');
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id dependant on data row index', () => {
      modifiedIdParams.index = 11;
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id dependant on spaceId', () => {
      modifiedIdParams.spaceId = 'test-1';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id not dependant on event._id', () => {
      modifiedIdParams.event._id = 'another-id';
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id not dependant on event._version', () => {
      modifiedIdParams.event._version = 100;
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id not dependant on event._index', () => {
      modifiedIdParams.event._index = 'packetbeat-*';
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id dependant on rule alertId', () => {
      modifiedIdParams.completeRule.alertId = 'another-alert-id';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id dependant on rule query', () => {
      modifiedIdParams.completeRule.ruleParams.query = 'from packetbeat*';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });
  });

  describe('non-aggregating query', () => {
    const nonAggIdParams = {
      event: mockEvent,
      spaceId: 'default',
      completeRule: mockRule,
      tuple: {
        to: moment('2010-10-20 04:43:12'),
        from: moment('2010-10-20 04:10:12'),
        maxSignals: 100,
      },
      isRuleAggregating: false,
      index: 10,
    };

    const id = generateAlertId(nonAggIdParams);
    let modifiedIdParams: Parameters<typeof generateAlertId>['0'];

    beforeEach(() => {
      modifiedIdParams = cloneDeep(nonAggIdParams);
    });

    it('creates id not dependant on time range tuple', () => {
      modifiedIdParams.tuple.from = moment('2010-10-20 04:20:12');
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id not dependant on data row index', () => {
      modifiedIdParams.index = 11;
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id dependant on spaceId', () => {
      modifiedIdParams.spaceId = 'test-1';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id dependant on event._id', () => {
      modifiedIdParams.event._id = 'another-id';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id dependant on event._version', () => {
      modifiedIdParams.event._version = 100;
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id dependant on event._index', () => {
      modifiedIdParams.event._index = 'packetbeat-*';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });
    it('creates id dependant on rule alertId', () => {
      modifiedIdParams.completeRule.alertId = 'another-alert-id';
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id not dependant on rule query', () => {
      modifiedIdParams.completeRule.ruleParams.query = 'from packetbeat*';
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });

    it('ignores inherited names when deriving the ID from expanded fields', () => {
      modifiedIdParams.expandedFields = ['toString', 'valueOf'];
      expect(generateAlertId(modifiedIdParams)).toBe(id);
    });

    it('creates id dependant on expandedFields fields in source event', () => {
      modifiedIdParams.expandedFields = ['agent.name'];
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });

    it('creates id not dependant on expandedFields fields, if they are not in event source', () => {
      modifiedIdParams.expandedFields = ['agent.type'];
      expect(id).toBe(generateAlertId(modifiedIdParams));
    });

    // when expanded fields empty, it means expanded field was dropped from ES|QL response, so we need to hash the whole event source object to properly deduplicate alerts
    it('creates id not dependant on empty expandedFields fields', () => {
      modifiedIdParams.expandedFields = [];
      expect(id).not.toBe(generateAlertId(modifiedIdParams));
    });
  });

  // Captured with object-hash 3.0.0 before removal. Changing them changes stored alert IDs.
  describe('legacy alert IDs', () => {
    const tuple = {
      to: moment.utc('2010-10-20T04:43:12.000Z'),
      from: moment.utc('2010-10-20T04:10:12.000Z'),
      maxSignals: 100,
    };
    const event: estypes.SearchHit<SignalSource> = {
      _id: 'test_id',
      _version: 2,
      _index: 'test_index',
      _source: {
        'agent.name': 'test-0',
        host: { name: 'host-1', ip: ['10.0.0.1', '10.0.0.2'] },
        'event.count': 3,
        'event.risky': true,
      },
    };

    it('keeps the ID of an aggregating query', () => {
      expect(
        generateAlertId({
          event,
          spaceId: 'default',
          completeRule: mockRule,
          tuple,
          isRuleAggregating: true,
          index: 10,
        })
      ).toBe('d9f76b09fa0304b46f161a6d22a5bb2c5ad361b6');
    });

    it('keeps the ID of a non-aggregating query with expanded fields', () => {
      expect(
        generateAlertId({
          event,
          spaceId: 'default',
          completeRule: mockRule,
          tuple,
          isRuleAggregating: false,
          index: 10,
          expandedFields: ['agent.name', 'host.ip', 'agent.type'],
        })
      ).toBe('36998737ead863806a7457e3c729d0dbb1a2c21c');
    });

    it('keeps the ID of a non-aggregating query that hashes the whole event', () => {
      expect(
        generateAlertId({
          event,
          spaceId: 'other-space',
          completeRule: mockRule,
          tuple,
          isRuleAggregating: false,
          index: 10,
          expandedFields: [],
        })
      ).toBe('00c0c638baf99269fbd7f83c61fc5eb952b522bf');
    });
  });
});
