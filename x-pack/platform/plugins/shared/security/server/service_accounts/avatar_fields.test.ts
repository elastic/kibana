/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toAvatarFields } from './avatar_fields';

describe('toAvatarFields', () => {
  it('keeps both fields when they are non-empty strings', () => {
    expect(toAvatarFields({ initials: 'NR', color: '#1a2b3c' })).toStrictEqual({
      initials: 'NR',
      color: '#1a2b3c',
    });
  });

  it('keeps one field without the other', () => {
    expect(toAvatarFields({ initials: '🙂' })).toStrictEqual({ initials: '🙂' });
    expect(toAvatarFields({ color: '#abc' })).toStrictEqual({ color: '#abc' });
  });

  it.each([undefined, null, '', 42, true, ['NR'], { initials: 'NR' }])(
    'leaves out initials and a color of %j',
    (value) => {
      const fields = toAvatarFields({ initials: value, color: value });

      expect(fields).toStrictEqual({});
      expect(fields).not.toHaveProperty('initials');
      expect(fields).not.toHaveProperty('color');
    }
  );

  it('leaves out both when none is given', () => {
    expect(toAvatarFields({})).toStrictEqual({});
  });

  it('ignores every other key, so a whole raw account can be passed', () => {
    const rawAccount = { username: 'kibana/a', roles: ['viewer'], initials: 'NR' };

    expect(toAvatarFields(rawAccount)).toStrictEqual({ initials: 'NR' });
  });
});
