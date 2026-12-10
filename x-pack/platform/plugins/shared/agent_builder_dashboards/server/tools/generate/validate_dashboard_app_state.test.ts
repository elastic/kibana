/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { LENS_EMBEDDABLE_TYPE } from '@kbn/lens-common';
import type {
  AttachmentPanel,
  DashboardAttachmentData,
} from '@kbn/agent-builder-dashboards-common';
import { createDashboardAppStateValidator } from './validate_dashboard_app_state';

const mockGetTransforms = jest.fn();

beforeEach(() => {
  mockGetTransforms.mockReset();
  mockGetTransforms.mockImplementation((type: string) =>
    type === 'vega'
      ? {
          schema: z
            .object({ spec: z.object({ format: z.literal('hjson'), value: z.string().min(1) }) })
            .strict(),
        }
      : type === 'markdown' || type === 'lens-dashboard-app'
        ? { schema: z.object({ content: z.string() }).strict() }
        : undefined
  );
});

const createValidator = () =>
  createDashboardAppStateValidator({ getTransforms: mockGetTransforms });

const validatePanel = (config: Record<string, unknown>, type = 'markdown') =>
  createValidator().validatePanel({
    id: 'panel',
    type,
    config,
    grid: { x: 0, y: 0, w: 24, h: 15 },
  } as AttachmentPanel);

describe('createDashboardAppStateValidator', () => {
  describe('validatePanel', () => {
    it('returns no problems for a valid panel', () => {
      expect(validatePanel({ content: '# Title' })).toEqual([]);
    });

    it('reports a config issue with its config path', () => {
      expect(validatePanel({ content: 1 })).toEqual([expect.stringMatching(/^config\.content: /)]);
    });

    it('reports one problem per unrecognized key', () => {
      expect(validatePanel({ content: '', size: 'l', color: 'red' })).toEqual([
        'config.size: Unrecognized key',
        'config.color: Unrecognized key',
      ]);
    });

    it('reports the issues of every union option', () => {
      mockGetTransforms.mockReturnValue({
        schema: z.union([
          z.object({ content: z.string() }),
          z.object({ ref_id: z.string() }).strict(),
        ]),
      });

      expect(validatePanel({ content: 1 })).toEqual([
        expect.stringMatching(
          /^config: No union option matched: \(content: .+\) \| \(ref_id: .+, Unrecognized keys: content\)$/
        ),
      ]);
    });

    it('truncates long union messages', () => {
      mockGetTransforms.mockReturnValue({
        schema: z.union([
          z.object({ content: z.string() }).strict(),
          z.object({ ref_id: z.string() }).strict(),
        ]),
      });
      const config = Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [`unknown_key_${index}`, 1])
      );

      const [problem] = validatePanel(config);

      expect(problem).toHaveLength('config: '.length + 1001);
      expect(problem.endsWith('…')).toBe(true);
    });

    it('does not validate panels of a type without a schema', () => {
      expect(validatePanel({ content: 1 }, 'image')).toEqual([]);
    });

    it.each([LENS_EMBEDDABLE_TYPE, 'markdown', 'custom_content'])(
      'does not validate %s panels while their type registers no schema',
      (type) => {
        mockGetTransforms.mockReturnValue({});

        expect(validatePanel({ content: 1 }, type)).toEqual([]);
      }
    );

    it('reports an ML panel without a schema as unavailable in this deployment', () => {
      expect(validatePanel({ job_ids: ['job-1'] }, 'ml_anomaly_charts')).toEqual([
        'type: panel type "ml_anomaly_charts" is not available in this deployment, so it cannot be added or edited. Do not retry it; tell the user it is unavailable.',
      ]);
    });

    it('validates vega panels with the vega schema', () => {
      expect(validatePanel({ spec: { format: 'hjson', value: '{mark: bar}' } }, 'vega')).toEqual(
        []
      );
      expect(validatePanel({ spec: '{mark: bar}' }, 'vega')).toEqual([
        expect.stringMatching(/^config\.spec: /),
      ]);
    });

    it('validates lens panels with the dashboard application lens schema', () => {
      validatePanel({ content: '' }, LENS_EMBEDDABLE_TYPE);

      expect(mockGetTransforms).toHaveBeenCalledWith('lens-dashboard-app');
    });
  });

  describe('validateDashboardFields', () => {
    it('returns no issues for valid dashboard fields', () => {
      expect(createValidator().validateDashboardFields({ title: 'Dashboard', panels: [] })).toEqual(
        []
      );
    });

    it('reports dashboard field issues at the field path', () => {
      expect(
        createValidator().validateDashboardFields({
          title: '',
          panels: [],
        } as DashboardAttachmentData)
      ).toEqual([{ path: ['title'], message: expect.any(String) }]);
    });

    it('accepts the dashboard settings the tool writes', () => {
      expect(
        createValidator().validateDashboardFields({
          title: 'Dashboard',
          panels: [],
          options: { hide_panel_borders: true, sync_cursor: true },
          esql_approximation: true,
        })
      ).toEqual([]);
    });

    it('reports an unknown options key, such as a typo, at its path', () => {
      expect(
        createValidator().validateDashboardFields({
          title: 'Dashboard',
          panels: [],
          options: { hide_borders: true },
        } as DashboardAttachmentData)
      ).toEqual([{ path: ['options', 'hide_borders'], message: 'Unrecognized key' }]);
    });
  });
});
