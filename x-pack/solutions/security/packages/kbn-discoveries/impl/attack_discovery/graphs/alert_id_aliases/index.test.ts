/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from '@langchain/core/documents';
import type { AttackDiscovery } from '@kbn/elastic-assistant-common';

import { getValidDiscoveries } from '../../hallucination_detection';
import { aliasAlertIds, restoreAlertIds, restoreAlertIdsInDocuments } from '.';

const ID_1 = '736f0b6c1f3a353d8b62c9d7e1a4f5b0c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7';
const ID_2 = '758f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';

const alert = (id: string, extra = ''): Document => ({
  metadata: {},
  pageContent: `@timestamp,2026-01-01T00:00:00.000Z\n_id,${id}\nhost.name,host-1${extra}`,
});

const discovery = (overrides: Partial<AttackDiscovery> = {}): AttackDiscovery => ({
  alertIds: [],
  detailsMarkdown: 'details',
  summaryMarkdown: 'summary',
  title: 'title',
  ...overrides,
});

describe('alert id aliases', () => {
  describe('aliasAlertIds', () => {
    it('replaces the _id line of each alert with an alias and records the real id', () => {
      const { alerts, aliasToId, prefix } = aliasAlertIds([alert(ID_1), alert(ID_2)]);

      expect(prefix).toBe('A');
      expect(alerts.map(({ pageContent }) => pageContent)).toEqual([
        '@timestamp,2026-01-01T00:00:00.000Z\n_id,A1\nhost.name,host-1',
        '@timestamp,2026-01-01T00:00:00.000Z\n_id,A2\nhost.name,host-1',
      ]);
      expect(aliasToId).toEqual(
        new Map([
          ['A1', ID_1],
          ['A2', ID_2],
        ])
      );
    });

    it('does not mutate the input alerts', () => {
      const input = [alert(ID_1)];

      aliasAlertIds(input);

      expect(input[0].pageContent).toContain(ID_1);
    });

    it('aliases ids that are not 64 hex characters', () => {
      const { alerts, aliasToId } = aliasAlertIds([alert('short-id-1')]);

      expect(alerts[0].pageContent).toContain('_id,A1');
      expect(aliasToId.get('A1')).toBe('short-id-1');
    });

    it('does not touch other lines that contain the id value', () => {
      const { alerts } = aliasAlertIds([alert(ID_1, `\nkibana.alert.uuid,${ID_1}`)]);

      expect(alerts[0].pageContent).toContain(`kibana.alert.uuid,${ID_1}`);
    });

    it('leaves a document without an _id line unchanged and records no alias', () => {
      const { alerts, aliasToId } = aliasAlertIds([{ metadata: {}, pageContent: 'alert 1' }]);

      expect(alerts[0].pageContent).toBe('alert 1');
      expect(aliasToId.size).toBe(0);
    });

    it('picks the next prefix when the numbered form already occurs in the alert text', () => {
      const { alerts, prefix } = aliasAlertIds([alert(ID_1, '\nmessage,saw A1 and A2')]);

      expect(prefix).toBe('AL');
      expect(alerts[0].pageContent).toContain('_id,AL1');
      expect(alerts[0].pageContent).toContain('message,saw A1 and A2');
    });

    it('ignores the _id line itself when checking for a prefix collision', () => {
      const { prefix } = aliasAlertIds([alert('A1')]);

      expect(prefix).toBe('A');
    });
  });

  describe('restoreAlertIdsInDocuments', () => {
    it('puts the real ids back', () => {
      const original = [alert(ID_1), alert(ID_2)];
      const { alerts, aliasToId } = aliasAlertIds(original);

      expect(restoreAlertIdsInDocuments(alerts, aliasToId)).toEqual(original);
    });

    it('returns the documents as they are when there are no aliases', () => {
      const docs = [{ metadata: {}, pageContent: 'alert 1' }];

      expect(restoreAlertIdsInDocuments(docs, new Map())).toBe(docs);
    });
  });

  describe('restoreAlertIds', () => {
    const aliasToId = new Map([
      ['A1', ID_1],
      ['A2', ID_2],
    ]);

    it('maps cited aliases back to the real ids', () => {
      const { discoveries, stats } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A2', 'A1'] })],
        prefix: 'A',
      });

      expect(discoveries?.[0].alertIds).toEqual([ID_2, ID_1]);
      expect(stats).toEqual({ normalized: 0, unknown: 0 });
    });

    it.each([['`A1`'], ['"A1"'], ['[A1]'], ['(A1)'], ['a1'], ['A1.'], [' A1 ']])(
      'restores the alias written as %p and counts it as normalized',
      (cited) => {
        const { discoveries, stats } = restoreAlertIds({
          aliasToId,
          discoveries: [discovery({ alertIds: [cited] })],
          prefix: 'A',
        });

        expect(discoveries?.[0].alertIds).toEqual([ID_1]);
        expect(stats).toEqual({ normalized: 1, unknown: 0 });
      }
    );

    it('leaves an unknown alias as written and counts it', () => {
      const { discoveries, stats } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A1', 'A99'] })],
        prefix: 'A',
      });

      expect(discoveries?.[0].alertIds).toEqual([ID_1, 'A99']);
      expect(stats).toEqual({ normalized: 0, unknown: 1 });
    });

    it('leaves a raw id as written, so a non-alias citation is still unknown', () => {
      const { discoveries, stats } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: [ID_1] })],
        prefix: 'A',
      });

      expect(discoveries?.[0].alertIds).toEqual([ID_1]);
      expect(stats.unknown).toBe(1);
    });

    it('removes alias citations from the text fields', () => {
      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [
          discovery({
            alertIds: ['A1'],
            detailsMarkdown: 'Script ran (A1-A2) then A2 spawned a shell',
            entitySummaryMarkdown: 'host A1',
            summaryMarkdown: 'Execution chain (A1, A2)',
            title: 'Malware A1',
          }),
        ],
        prefix: 'A',
      });

      expect(discoveries?.[0]).toEqual(
        expect.objectContaining({
          detailsMarkdown: 'Script ran then spawned a shell',
          entitySummaryMarkdown: 'host',
          summaryMarkdown: 'Execution chain',
          title: 'Malware',
        })
      );
    });

    it('does not add text fields a discovery does not have', () => {
      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A1'] })],
        prefix: 'A',
      });

      expect(discoveries?.[0]).not.toHaveProperty('entitySummaryMarkdown');
    });

    it('returns null discoveries as null', () => {
      expect(restoreAlertIds({ aliasToId, discoveries: null, prefix: 'A' }).discoveries).toBeNull();
    });

    it('returns the discoveries as they are when there are no aliases', () => {
      const input = [discovery({ alertIds: ['A1'] })];

      expect(restoreAlertIds({ aliasToId: new Map(), discoveries: input, prefix: 'A' })).toEqual({
        discoveries: input,
        stats: { normalized: 0, unknown: 0 },
      });
    });
  });

  describe('with the hallucination filter', () => {
    const existingAlertIds = new Set([ID_1, ID_2]);

    it('keeps a discovery that cites aliases, with the real ids', () => {
      const { aliasToId, prefix } = aliasAlertIds([alert(ID_1), alert(ID_2)]);
      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A1', 'A2'] })],
        prefix,
      });

      const valid = getValidDiscoveries({
        attackDiscoveries: discoveries ?? [],
        existingAlertIds,
      });

      expect(valid).toHaveLength(1);
      expect(valid[0].alertIds).toEqual([ID_1, ID_2]);
    });

    it('still rejects a discovery that cites an alias that was not in context', () => {
      const { aliasToId, prefix } = aliasAlertIds([alert(ID_1), alert(ID_2)]);
      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A1', 'A3'] })],
        prefix,
      });

      expect(
        getValidDiscoveries({ attackDiscoveries: discoveries ?? [], existingAlertIds })
      ).toEqual([]);
    });
  });
});
