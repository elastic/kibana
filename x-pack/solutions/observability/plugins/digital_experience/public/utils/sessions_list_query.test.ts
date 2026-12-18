/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isRight } from 'fp-ts/Either';
import { EXPERIENCE_RATINGS } from '../../common/experience_rating';
import { sessionsListQueryRt } from './sessions_list_query';

describe('sessionsListQueryRt experience', () => {
  it.each(EXPERIENCE_RATINGS)('decodes and encodes %s unchanged', (rating) => {
    const decoded = sessionsListQueryRt.decode({ experience: rating });

    expect(isRight(decoded)).toBe(true);
    if (isRight(decoded)) {
      expect(decoded.right).toEqual({ experience: rating });
      expect(sessionsListQueryRt.encode(decoded.right)).toEqual({ experience: rating });
    }
  });

  it('leaves experience out when it is unset', () => {
    const decoded = sessionsListQueryRt.decode({});

    expect(isRight(decoded) && decoded.right.experience).toBeUndefined();
  });

  it('rejects a rating that does not exist', () => {
    expect(isRight(sessionsListQueryRt.decode({ experience: 'terrible' }))).toBe(false);
  });
});
