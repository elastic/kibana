/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_ATTACK_TITLE_LENGTH } from '../attack';
import { buildAttackAttachment } from './build_attack_attachment';

const baseAttack = {
  id: 'attack-1',
  index: '.alerts-security.attack.discovery.alerts-default',
  alertsIndex: '.alerts-security.alerts-default',
  title: 'Title',
};

describe('buildAttackAttachment', () => {
  it('does not cut a {{ field value }} token in half when truncating', () => {
    const prefix = 'a'.repeat(MAX_ATTACK_TITLE_LENGTH - 5);
    const { metadata } = buildAttackAttachment({
      ...baseAttack,
      title: `${prefix}{{ host.name host-1 }} tail`,
    });

    expect(metadata?.title).toBe(prefix);
  });

  it('keeps the entity count and the resolved index', () => {
    const { metadata } = buildAttackAttachment({ ...baseAttack, entityCount: 3 });

    expect(metadata).toEqual(expect.objectContaining({ entityCount: 3, index: baseAttack.index }));
  });

  it('de-anonymises the title with the replacements', () => {
    const { metadata } = buildAttackAttachment({
      ...baseAttack,
      title: 'Attack on 11111111-aaaa',
      replacements: { '11111111-aaaa': 'host-1' },
    });

    expect(metadata?.title).toBe('Attack on host-1');
  });
});
