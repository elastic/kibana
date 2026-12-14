/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import { alertDraft, draftFromEcs, entityDraft, eventDraft } from './drafts';

describe('conversation attachment drafts', () => {
  it('stores an alert by id and index', () => {
    expect(alertDraft({ id: 'a1', index: 'alerts', label: 'Rule' })).toEqual({
      type: SecurityAgentBuilderAttachments.alert,
      data: {
        alert: 'id=a1 index=alerts',
        alert_id: 'a1',
        index: 'alerts',
        attachmentLabel: 'Rule',
      },
    });
  });

  it('stores an event by id and index', () => {
    expect(eventDraft({ id: 'e1', index: 'logs', label: 'Event' }).type).toBe(
      SecurityAgentBuilderAttachments.event
    );
  });

  it('stores an entity by identifier', () => {
    expect(entityDraft({ id: 'host-1', name: 'web', type: 'host' }).data).toMatchObject({
      identifier: 'host-1',
      identifierType: 'host',
      attachmentLabel: 'web',
    });
  });

  it('picks an event draft when the document is not an alert', () => {
    expect(draftFromEcs({ _id: 'e1', _index: 'logs', event: { kind: ['event'] } })?.type).toBe(
      SecurityAgentBuilderAttachments.event
    );
  });
});
