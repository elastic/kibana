/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  findAllowedSlackChannel,
  getAllowedSlackChannelLabel,
  getAllowedSlackChannelValue,
  getSlackChannelIssue,
  isSlackChannelAllowed,
  type SlackAllowedChannel,
} from './scheduled_reports';

describe('allowed Slack channels', () => {
  const withIds: SlackAllowedChannel[] = [
    { id: 'C0123456789', name: 'web-performance' },
    { id: 'C0987654321', name: '#ops' },
  ];
  const namesOnly: SlackAllowedChannel[] = [{ name: 'web-performance' }, { name: '#ops' }];

  describe('isSlackChannelAllowed', () => {
    it.each([undefined, []])('allows any channel without a list (%p)', (allowed) => {
      expect(isSlackChannelAllowed('C1111111111', allowed)).toBe(true);
      expect(isSlackChannelAllowed('#anything', allowed)).toBe(true);
    });

    it('allows the IDs of the list and the names of the list, with or without the #', () => {
      expect(isSlackChannelAllowed('C0123456789', withIds)).toBe(true);
      expect(isSlackChannelAllowed('#web-performance', withIds)).toBe(true);
      expect(isSlackChannelAllowed('#ops', withIds)).toBe(true);
    });

    it('refuses an ID or a name that is not in the list', () => {
      expect(isSlackChannelAllowed('C1111111111', withIds)).toBe(false);
      expect(isSlackChannelAllowed('#general', withIds)).toBe(false);
      expect(isSlackChannelAllowed('', withIds)).toBe(false);
    });

    it('does not restrict IDs when the list has none, like the connector, but still restricts names', () => {
      expect(isSlackChannelAllowed('C1111111111', namesOnly)).toBe(true);
      expect(isSlackChannelAllowed('#web-performance', namesOnly)).toBe(true);
      expect(isSlackChannelAllowed('#general', namesOnly)).toBe(false);
    });
  });

  describe('findAllowedSlackChannel', () => {
    it('finds an entry by its ID, or by its name when the channel starts with #', () => {
      expect(findAllowedSlackChannel('C0987654321', withIds)).toBe(withIds[1]);
      expect(findAllowedSlackChannel('#web-performance', withIds)).toBe(withIds[0]);
      expect(findAllowedSlackChannel('#ops', withIds)).toBe(withIds[1]);
      expect(findAllowedSlackChannel('web-performance', withIds)).toBeUndefined();
    });
  });

  describe('what is sent and shown for an entry', () => {
    it('sends the ID when there is one and the #name when there is not', () => {
      expect(getAllowedSlackChannelValue(withIds[0])).toBe('C0123456789');
      expect(getAllowedSlackChannelValue({ name: 'web-performance' })).toBe('#web-performance');
      expect(getAllowedSlackChannelValue({ name: '#ops' })).toBe('#ops');
    });

    it('shows the name starting with # once', () => {
      expect(getAllowedSlackChannelLabel({ name: 'web-performance' })).toBe('#web-performance');
      expect(getAllowedSlackChannelLabel({ name: '#ops' })).toBe('#ops');
    });
  });
});

describe('getSlackChannelIssue', () => {
  const slackV2 = { connectorTypeId: '.slack2' };
  const elasticSlackApp = { connectorTypeId: '.slack2', canAttachFiles: false as const };
  const slackApi = { connectorTypeId: '.slack_api' };
  const webhook = { connectorTypeId: '.slack' };

  it('takes no channel from a webhook, which posts where it belongs', () => {
    expect(getSlackChannelIssue(webhook, '')).toBeUndefined();
    expect(getSlackChannelIssue(webhook, '#anything')).toBeUndefined();
  });

  it('asks for a channel from every other connector', () => {
    for (const connector of [slackV2, elasticSlackApp, slackApi]) {
      expect(getSlackChannelIssue(connector, '')).toBe('required');
    }
  });

  it('takes only the ID of a channel for a connector that uploads the PDF', () => {
    expect(getSlackChannelIssue(slackV2, 'C0123456789')).toBeUndefined();
    for (const channel of ['#web', 'web-performance', 'c0123456789', 'C1']) {
      expect(getSlackChannelIssue(slackV2, channel)).toBe('idOnly');
    }
  });

  it('takes a name or an ID for the Elastic Slack app, which does not upload', () => {
    expect(getSlackChannelIssue(elasticSlackApp, '#general')).toBeUndefined();
    expect(getSlackChannelIssue(elasticSlackApp, 'C0123456789')).toBeUndefined();
  });

  it('takes an ID or a #name for the Slack API connector', () => {
    expect(getSlackChannelIssue(slackApi, 'C0123456789')).toBeUndefined();
    expect(getSlackChannelIssue(slackApi, '#web-performance')).toBeUndefined();
    for (const channel of ['web-performance', '#', '# web', 'c0123456789']) {
      expect(getSlackChannelIssue(slackApi, channel)).toBe('idOrName');
    }
  });

  it('takes only the allowed channels for a connector that has a list', () => {
    const limited = {
      ...slackApi,
      allowedChannels: [{ id: 'C0123456789', name: 'web-performance' }],
    };

    expect(getSlackChannelIssue(limited, 'C0123456789')).toBeUndefined();
    expect(getSlackChannelIssue(limited, '#web-performance')).toBeUndefined();
    expect(getSlackChannelIssue(limited, '#general')).toBe('notAllowed');
    expect(getSlackChannelIssue(limited, 'C9999999999')).toBe('notAllowed');
  });
});
