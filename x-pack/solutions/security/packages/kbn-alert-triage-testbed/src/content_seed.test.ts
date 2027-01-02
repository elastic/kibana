/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { reseedContent } from './content_seed';
import { CLOUD_PACK } from './packs/cloud_pack';
import { GENEVE_PACK } from './packs/geneve_pack';
import { THIN_PACK } from './packs/thin_pack';
import { VOLUME_PACK } from './packs/volume_pack';
import { planRecords } from './render';
import type { PlannedRecord } from './render';

const planned = planRecords([...CLOUD_PACK, ...THIN_PACK, ...GENEVE_PACK, ...VOLUME_PACK], {
  recurrence: { profile: 'routine_heavy', seed: 'seed' },
});
const jsonOf = (entries: PlannedRecord[]): string =>
  JSON.stringify(entries.map((entry) => [entry.fields, entry.events, entry.attribution]));
const distinct = (entries: PlannedRecord[], field: string): number =>
  new Set(
    entries.map((entry) => String(entry.fields[field])).filter((value) => value !== 'undefined')
  ).size;

describe('reseedContent', () => {
  const reseeded = reseedContent(planned, 'draw-1');

  it('plans the same records with other person names and addresses', () => {
    expect(reseeded).toHaveLength(planned.length);
    expect(jsonOf(reseeded)).not.toEqual(jsonOf(planned));
    for (const name of ['a-chen', 'amara.okoye', 'Amara Okoye']) {
      expect(jsonOf(planned)).toContain(name);
      expect(jsonOf(reseeded)).not.toContain(name);
    }
    expect(jsonOf(reseeded)).not.toContain('10.40.1.17"');
  });

  it('keeps equal values equal and different values different, so twins and histories still line up', () => {
    for (const field of ['user.name', 'source.ip', 'okta.actor.alternate_id', 'github.actor']) {
      expect(distinct(reseeded, field)).toBe(distinct(planned, field));
    }
    const pairs = (entries: PlannedRecord[]) =>
      new Set(entries.map((entry) => `${entry.fields['user.name']}|${entry.fields['source.ip']}`))
        .size;
    expect(pairs(reseeded)).toBe(pairs(planned));
  });

  it('rewrites the attribution value with the field it was taken from', () => {
    const attributed = reseeded.filter((entry) => entry.attribution !== undefined);
    expect(attributed.length).toBeGreaterThan(0);
    for (const entry of attributed) {
      const by = entry.scenario.attributeBy as string;
      expect(entry.attribution).toBe(String(entry.fields[by]));
    }
  });

  it('leaves service accounts, role names and user agents as they were', () => {
    for (const text of ['svc-backup', 'build-admin', 'Boto3/1.34.40', 'GitHub CLI 2.42.1']) {
      expect(jsonOf(planned)).toContain(text);
      expect(jsonOf(reseeded)).toContain(text);
    }
  });

  it('does not rename built-in account names that look like a person', () => {
    const accounts = ['root', 'admin'].map((name) => ({
      ...planned[0],
      fields: { 'user.name': name },
      events: [{ 'user.name': name }],
      attribution: undefined,
    }));
    expect(jsonOf(reseedContent(accounts, 'draw-1'))).toEqual(jsonOf(accounts));
  });

  it('is the same for the same seed and different for another seed', () => {
    expect(jsonOf(reseedContent(planned, 'draw-1'))).toEqual(jsonOf(reseeded));
    expect(jsonOf(reseedContent(planned, 'draw-2'))).not.toEqual(jsonOf(reseeded));
  });

  it('keeps an address inside its own /24 so internal and documentation ranges keep their meaning', () => {
    const before = planned.map((entry) => String(entry.fields['source.ip'] ?? ''));
    const after = reseeded.map((entry) => String(entry.fields['source.ip'] ?? ''));
    before.forEach((address, at) => {
      if (/^\d+\.\d+\.\d+\.\d+$/.test(address)) {
        expect(after[at].split('.').slice(0, 3)).toEqual(address.split('.').slice(0, 3));
      }
    });
  });
});
