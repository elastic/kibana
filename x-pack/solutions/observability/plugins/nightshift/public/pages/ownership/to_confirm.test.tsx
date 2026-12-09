/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReviewItem } from './ownership_model';
import { answersFor } from './to_confirm';

const seen = '2026-12-01T00:00:00.000Z';
const items: ReviewItem[] = [
  {
    kind: 'field',
    key: 'field',
    entity: 'team',
    id: 'checkout',
    field: 'slack_channel',
    current: '#checkout-alerts',
    suggestion: {
      id: 's1',
      field: 'slack_channel',
      value: '#checkout-oncall',
      source: 'Rootly',
      evidence: 'Used in 3 investigations',
      seen_at: seen,
    },
  },
  {
    kind: 'owner_move',
    key: 'move',
    service: 'payments-api',
    from: 'Checkout',
    to: 'Payments',
    suggestion: { id: 's2', field: 'owner', value: 'Payments', source: 'Rootly', seen_at: seen },
  },
  {
    kind: 'new_service',
    key: 'service',
    service: 'checkout-worker',
    team: 'checkout',
    teamName: 'Checkout',
    source: 'PagerDuty',
  },
];

const mutation = () => ({ mutate: jest.fn() });
const actions = {
  acceptTeam: mutation(),
  dismissTeam: mutation(),
  acceptService: mutation(),
  dismissService: mutation(),
} as unknown as Parameters<typeof answersFor>[1];

describe('answersFor', () => {
  it('a team field is accepted or dismissed by its suggestion id', () => {
    const answers = answersFor(items[0], actions);
    answers.yes.run();
    answers.no.run();
    expect(actions.acceptTeam.mutate).toHaveBeenCalledWith({ id: 'checkout', suggestion_id: 's1' });
    expect(actions.dismissTeam.mutate).toHaveBeenCalledWith({
      id: 'checkout',
      suggestion_id: 's1',
    });
  });

  it('an owner move and a suggested service call the service routes', () => {
    answersFor(items[1], actions).yes.run();
    answersFor(items[2], actions).yes.run();
    answersFor(items[2], actions).no.run();
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({
      id: 'payments-api',
      suggestion_id: 's2',
    });
    expect(actions.acceptService.mutate).toHaveBeenCalledWith({
      id: 'checkout-worker',
      team: 'checkout',
    });
    expect(actions.dismissService.mutate).toHaveBeenCalledWith({
      id: 'checkout-worker',
      team: 'checkout',
    });
  });
});
