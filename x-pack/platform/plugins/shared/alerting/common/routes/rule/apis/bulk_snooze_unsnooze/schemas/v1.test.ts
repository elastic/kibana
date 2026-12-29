/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_BULK_SNOOZE_ALERT_INSTANCES,
  MAX_ID_LENGTH,
  MAX_SNOOZED_INSTANCE_ID_LENGTH,
} from '../../../../../max_alert_limit';
import { bulkUnsnoozeAlertsBodySchema } from './v1';

describe('bulk_snooze_unsnooze schemas', () => {
  describe('bulkUnsnoozeAlertsBodySchema', () => {
    it('accepts valid unsnooze payload', () => {
      const value = bulkUnsnoozeAlertsBodySchema.validate({
        rules: [{ rule_id: 'r1', alert_instance_ids: ['a1', 'a2'] }],
      });
      expect(value.rules).toHaveLength(1);
    });

    it('accepts long alert_instance_ids up to MAX_SNOOZED_INSTANCE_ID_LENGTH', () => {
      const longInstanceId = 'x'.repeat(MAX_SNOOZED_INSTANCE_ID_LENGTH);
      const value = bulkUnsnoozeAlertsBodySchema.validate({
        rules: [{ rule_id: 'r1', alert_instance_ids: [longInstanceId] }],
      });
      expect(value.rules[0].alert_instance_ids[0]).toBe(longInstanceId);
    });

    it('rejects rule_id exceeding MAX_ID_LENGTH', () => {
      expect(() =>
        bulkUnsnoozeAlertsBodySchema.validate({
          rules: [{ rule_id: 'r'.repeat(MAX_ID_LENGTH + 1), alert_instance_ids: ['a1'] }],
        })
      ).toThrow();
    });

    it('rejects empty rule_id or empty alert_instance_id', () => {
      expect(() =>
        bulkUnsnoozeAlertsBodySchema.validate({
          rules: [{ rule_id: '', alert_instance_ids: ['a1'] }],
        })
      ).toThrow();

      expect(() =>
        bulkUnsnoozeAlertsBodySchema.validate({
          rules: [{ rule_id: 'r1', alert_instance_ids: [''] }],
        })
      ).toThrow();
    });

    it('rejects total alert instances exceeding MAX_BULK_SNOOZE_ALERT_INSTANCES', () => {
      expect(() =>
        bulkUnsnoozeAlertsBodySchema.validate({
          rules: [
            {
              rule_id: 'r1',
              alert_instance_ids: Array.from(
                { length: MAX_BULK_SNOOZE_ALERT_INSTANCES },
                (_, i) => `a-${i}`
              ),
            },
            { rule_id: 'r2', alert_instance_ids: ['overflow'] },
          ],
        })
      ).toThrow(
        `the total number of alert instances cannot exceed ${MAX_BULK_SNOOZE_ALERT_INSTANCES}`
      );
    });
  });
});
