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

  describe('readable text after the alias citations are removed', () => {
    const scrub = (detailsMarkdown: string) =>
      restoreAlertIds({
        aliasToId: new Map(
          [1, 2, 3, 4, 5].map((n): [string, string] => [`AL${n}`, `${ID_1}-${n}`])
        ),
        discoveries: [discovery({ detailsMarkdown })],
        prefix: 'AL',
      }).discoveries?.[0].detailsMarkdown;

    it.each([
      ['Alerts (AL1 through AL4) show', 'Alerts show'],
      ['Alerts (AL1 to AL4) show', 'Alerts show'],
      ['See alerts AL1–AL3.', 'See alerts.'],
      ['See alerts AL1—AL3.', 'See alerts.'],
      ['See alerts AL1-AL3.', 'See alerts.'],
      ['see AL1 to AL3 here', 'see here'],
      ['see AL1 through AL3 here', 'see here'],
      ['AL1 ran first', 'ran first'],
      ['AL1-AL3 ran first', 'ran first'],
      ['  AL1  ran first', 'ran first'],
    ])('turns %p into %p', (input, expected) => {
      expect(scrub(input)).toBe(expected);
    });

    it('leaves a range whose second end is not an alias', () => {
      expect(scrub('Value AL1 to web-01')).toBe('Value to web-01');
    });

    it('leaves text that has no alias unchanged, including its leading space', () => {
      expect(scrub(' leading and trailing ')).toBe(' leading and trailing ');
    });

    it('scrubs an alias in any letter case, as the id restore accepts it', () => {
      expect(scrub('Saw (al1, Al2) and then al1')).toBe('Saw and then');
    });

    it('does not scrub a word that only starts like an alias', () => {
      expect(scrub('host al1x and xAL1 and AL1x')).toBe('host al1x and xAL1 and AL1x');
    });

    it('chooses a prefix that also avoids a lower case occurrence in the alert text', () => {
      const { prefix } = aliasAlertIds([alert(ID_1, '\nmessage,saw a1 and a2')]);

      expect(prefix).toBe('AL');
    });
  });

  describe('alias citations written as prose', () => {
    const scrub = (detailsMarkdown: string) =>
      restoreAlertIds({
        aliasToId: new Map([1, 2, 3, 4, 5].map((n): [string, string] => [`A${n}`, `${ID_1}-${n}`])),
        discoveries: [discovery({ detailsMarkdown })],
        prefix: 'A',
      }).discoveries?.[0].detailsMarkdown;

    it.each([
      ['(alerts A1, A2 and A3)', '(alerts)'],
      ['See A1, A2, A3 for details.', 'See for details.'],
      ['See A1, A2, and A3 for details.', 'See for details.'],
      ['See A1 and A2 for details.', 'See for details.'],
      ['See A1 or A2 for details.', 'See for details.'],
      ['Evidence: [A1], [A2].', 'Evidence.'],
      ['Evidence: [A1, A2].', 'Evidence.'],
      ['Evidence: A1; A2.', 'Evidence.'],
      ['alerts A1+A2 ran', 'alerts ran'],
      ['A1/A2', ''],
      ['A1 & A2 ran', 'ran'],
      ['ran, A1, then stopped', 'ran, then stopped'],
      ['A1: details', 'details'],
      ['Chain (A1 A2).', 'Chain.'],
      ['Moved A1 to host-2', 'Moved to host-2'],
    ])('turns %p into %p', (input, expected) => {
      expect(scrub(input)).toBe(expected);
    });

    it('keeps the words of a parenthesis that mixes aliases and words, without a stray space', () => {
      expect(scrub('Chain (A1 A2 and related)')).toBe('Chain (and related)');
    });

    it('only removes aliases of this generation', () => {
      expect(scrub('OWASP A01 and stage A200 hold')).toBe('OWASP A01 and stage A200 hold');
    });

    it('stops a list at the first token that is not an alias of this generation', () => {
      expect(scrub('see A1 and A99 here')).toBe('see and A99 here');
    });

    it.each([
      ['Paragraph one.\n\nA1 shows the dropper.', 'Paragraph one.\n\nshows the dropper.'],
      [
        '* {{ host.name h1 }} ran wscript.exe\n\nA1, A2 and A3 show the chain.',
        '* {{ host.name h1 }} ran wscript.exe\n\nshow the chain.',
      ],
      ['Line one.\nA1 ran first.', 'Line one.\nran first.'],
      ['Line one.\nA1: ran first.', 'Line one.\nran first.'],
      ['* item\n* A1 ran', '* item\n* ran'],
      ['Line one. A1 ran first.', 'Line one. ran first.'],
    ])('keeps the line breaks before a citation: %p', (input, expected) => {
      expect(scrub(input)).toBe(expected);
    });

    it.each([
      ['Alerts `A1`, `A2` and `A3` show staging.', 'Alerts show staging.'],
      ['Alerts **A1** and **A2** show staging.', 'Alerts show staging.'],
      ['Seen in `A1`-`A3` and **A4**.', 'Seen in.'],
      ['Chain (**A1**, `A2`).', 'Chain.'],
      ['Alert `A1` ran', 'Alert ran'],
    ])('removes the backticks or bold markers around a citation: %p', (input, expected) => {
      expect(scrub(input)).toBe(expected);
    });

    it('does not remove a wrapper that is not closed around the alias', () => {
      expect(scrub('Alert **A1` ran')).toBe('Alert **` ran');
    });

    it('restores the real id inside an _id field token instead of removing the alias', () => {
      expect(scrub('Saw {{ _id A1 }} and {{ _id  a2 }}.')).toBe(
        `Saw {{ _id ${ID_1}-1 }} and {{ _id  ${ID_1}-2 }}.`
      );
    });

    it('does not restore an alias that is not of this generation inside an _id token', () => {
      expect(scrub('Saw {{ _id A99 }}')).toBe('Saw {{ _id A99 }}');
    });
  });

  describe('an anonymized _id', () => {
    it('restores the token that is on the _id line, so the replacements step can resolve it', () => {
      const token = 'anon-6b1f0c2e-9d3a';
      const { aliasToId, prefix } = aliasAlertIds([alert(token)]);

      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: ['A1'] })],
        prefix,
      });

      expect(aliasToId.get('A1')).toBe(token);
      expect(discoveries?.[0].alertIds).toEqual([token]);
    });
  });

  describe('model output that is hostile to a regular expression', () => {
    // generous, so a loaded CI agent does not fail a linear scrub; the inputs are large enough that a
    // scan that is quadratic, or a regular expression that backtracks, takes seconds
    const MAX_MS = 1000;
    // the scrub only removes aliases of the generation, so the map holds every alias the text cites
    const aliasToId = new Map(
      Array.from({ length: 2000 }, (_, index): [string, string] => [`AL${index + 1}`, ID_1])
    );

    const run = (overrides: Partial<AttackDiscovery>) => {
      const start = Date.now();
      const { discoveries, stats } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery(overrides)],
        prefix: 'AL',
      });
      return { discovery: discoveries?.[0], stats, elapsedMs: Date.now() - start };
    };

    const aliasList = (count: number, separator = ', ') =>
      Array.from({ length: count }, (_, index) => `AL${index + 1}`).join(separator);

    it.each([[26], [200]])(
      'scrubs a parenthesized alias list that never closes in linear time (%p aliases)',
      (count) => {
        const { discovery: result, elapsedMs } = run({
          detailsMarkdown: `see (${aliasList(count)} and others`,
        });

        expect(elapsedMs).toBeLessThan(MAX_MS);
        expect(result?.detailsMarkdown).not.toMatch(/AL\d+/);
      }
    );

    it('keeps the text around an unclosed alias list', () => {
      const { discovery: result } = run({ detailsMarkdown: 'see (AL1, AL2 and others' });

      expect(result?.detailsMarkdown).toBe('see (and others');
    });

    it.each([
      [
        'a bracketed list that never closes',
        (count: number) => `see [${aliasList(count)} and more`,
      ],
      ['a long chain of aliases and conjunctions', (count: number) => aliasList(count, ' and ')],
      ['a long chain of bracketed aliases', (count: number) => `[AL1], `.repeat(count)],
      ['alternating openers that never close', (count: number) => '[(AL1, '.repeat(count)],
    ])('scrubs %s in linear time', (_name, build) => {
      const { discovery: result, elapsedMs } = run({ detailsMarkdown: build(2000) });

      expect(elapsedMs).toBeLessThan(MAX_MS);
      expect(result?.detailsMarkdown).not.toMatch(/AL\d+/);
    });

    it('scrubs a very long chain of the same alias in linear time', () => {
      const { discovery: result, elapsedMs } = run({
        detailsMarkdown: `x ${'AL1 and '.repeat(20000)}AL1 y`,
      });

      expect(elapsedMs).toBeLessThan(MAX_MS);
      expect(result?.detailsMarkdown).toBe('x y');
    });

    it('scrubs many opening parentheses followed by long alias lists in linear time', () => {
      const { discovery: result, elapsedMs } = run({
        detailsMarkdown: `${'('.repeat(5000)}${aliasList(2000)}`,
      });

      expect(elapsedMs).toBeLessThan(MAX_MS);
      expect(result?.detailsMarkdown).not.toMatch(/AL\d+/);
    });

    it('scrubs closed alias groups with each supported separator', () => {
      const { discovery: result } = run({
        detailsMarkdown:
          'a (AL1-AL2) b (AL1, AL2) c (AL1 and AL2) d (AL1 & AL2) e (AL1; AL2) f (AL1)',
      });

      expect(result?.detailsMarkdown).toBe('a b c d e f');
    });

    it('does not scrub a group that holds something other than aliases', () => {
      const { discovery: result } = run({ detailsMarkdown: 'host (AL1 on web-01)' });

      expect(result?.detailsMarkdown).toBe('host (on web-01)');
    });

    it('handles a long run of whitespace after an alias in linear time', () => {
      const { discovery: result, elapsedMs } = run({
        detailsMarkdown: `AL1${' '.repeat(50000)}x`,
      });

      expect(elapsedMs).toBeLessThan(MAX_MS);
      expect(result?.detailsMarkdown).toBe('x');
    });

    it('normalizes a cited id with a long run of quote characters in linear time', () => {
      const start = Date.now();
      const { stats } = restoreAlertIds({
        aliasToId,
        discoveries: [discovery({ alertIds: [`x${"'".repeat(100000)}x`] })],
        prefix: 'AL',
      });

      expect(Date.now() - start).toBeLessThan(MAX_MS);
      expect(stats).toEqual({ normalized: 0, unknown: 1 });
    });
  });

  describe('prefix choice when every candidate occurs in the alert text', () => {
    const colliding = alert(ID_1, '\nmessage,A1 AL1 ID1 and ZZ1 appear in the text');

    it('picks a prefix that does not occur in the alert text', () => {
      const { prefix, alerts } = aliasAlertIds([colliding]);

      expect(prefix).toBe('ZZZ');
      expect(alerts[0].pageContent).toContain('_id,ZZZ1');
    });

    it('does not scrub a legitimate reference that looks like the fallback of an earlier version', () => {
      const { aliasToId, prefix } = aliasAlertIds([colliding]);
      const { discoveries } = restoreAlertIds({
        aliasToId,
        discoveries: [
          discovery({ alertIds: ['ZZZ1'], detailsMarkdown: '{{ host.name ZZ1 }} ran it (ZZZ1)' }),
        ],
        prefix,
      });

      expect(discoveries?.[0].detailsMarkdown).toBe('{{ host.name ZZ1 }} ran it');
    });

    it('keeps looking while the longer prefix also occurs', () => {
      const { prefix } = aliasAlertIds([alert(ID_1, '\nmessage,A1 AL1 ID1 ZZ1 ZZZ1')]);

      expect(prefix).toBe('ZZZZ');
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
