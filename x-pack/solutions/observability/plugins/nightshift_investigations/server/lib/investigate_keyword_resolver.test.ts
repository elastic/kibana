/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Boom } from '@hapi/boom';
import { isBoom } from '@hapi/boom';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { ConversationOriginType } from '@kbn/agent-builder-common';
import { InvestigationQuotaDeniedError, InvestigationUnavailableError } from '../client/errors';
import { createInvestigateKeywordResolver } from './investigate_keyword_resolver';
import { USER_FACING_ERROR_HEADER } from './slack_turn_admission';

const origin = {
  type: ConversationOriginType.Slack,
  external_conversation_id: 'slack:T1:C1:1.1',
};

const startedEvent = {
  investigation_id: 'inv-1',
  trigger_type: 'manual',
  entry_point: 'slack',
  subject_type: 'slack_thread',
  is_follow_up: false,
} as const;

const setup = ({
  available = true,
  hasWritePrivilege = true,
  open = jest.fn().mockResolvedValue({
    investigationId: 'inv-1',
    outcome: 'opened',
    startedEvent,
    release: jest.fn(),
  }),
}: { available?: boolean; hasWritePrivilege?: boolean; open?: jest.Mock } = {}) => {
  const telemetry = { reportInvestigationStarted: jest.fn() };
  const security = {
    authz: {
      mode: { useRbacForRequest: () => true },
      actions: { api: { get: (privilege: string) => `api:${privilege}` } },
      checkPrivilegesDynamicallyWithRequest: () => async () => ({
        hasAllRequested: hasWritePrivilege,
      }),
    },
  } as unknown as SecurityPluginStart;
  const resolve = createInvestigateKeywordResolver({
    getClient: () => ({ isAvailable: async () => available, open }),
    getSecurity: () => security,
    telemetry,
    getSettingsUrl: (spaceId) => `https://kibana.example/s/${spaceId}/app/nightshift/settings`,
    logger: { info: jest.fn() } as unknown as Logger,
  });
  const run = (input: string, originOverride = origin) =>
    resolve({ origin: originOverride, spaceId: 'default', request: {} as KibanaRequest, input });
  return { run, open, telemetry };
};

describe('createInvestigateKeywordResolver', () => {
  it.each([
    ['investigate checkout latency', 'checkout latency'],
    ['@elastic investigate checkout latency', 'checkout latency'],
    ['@elastic  Investigate: x', 'x'],
    ['@elastic @other investigate x', 'x'],
    ['  Investigate: checkout latency\n\nthread context', 'checkout latency\n\nthread context'],
    ['@elastic INVESTIGATE', undefined],
  ])('opens an investigation for a leading keyword in %j', async (input, message) => {
    const { run, open } = setup();

    await expect(run(input)).resolves.toMatchObject({ conversationId: 'inv-1' });
    expect(open).toHaveBeenCalledWith(
      {
        subject: { type: 'slack_thread', id: origin.external_conversation_id },
        trigger_type: 'manual',
        ...(message ? { message } : {}),
        slack_thread: {
          workspace: 'T1',
          channel: 'C1',
          thread_ts: '1.1',
          external_conversation_id: origin.external_conversation_id,
        },
      },
      { entryPoint: 'slack' }
    );
  });

  it.each([
    ['an encoded key', 'slack:T%201:C1:1.1', { workspace: 'T 1', channel: 'C1', thread_ts: '1.1' }],
    ['an unparseable key', 'not-a-thread-key', undefined],
    ['a key with extra parts', 'slack:T1:C1:1.1:extra', undefined],
  ])('records the Slack thread from %s', async (_name, key, thread) => {
    const { run, open } = setup();

    await run('investigate x', { ...origin, external_conversation_id: key });

    expect(open).toHaveBeenCalledWith(
      {
        subject: { type: 'slack_thread', id: key },
        trigger_type: 'manual',
        message: 'x',
        ...(thread ? { slack_thread: { ...thread, external_conversation_id: key } } : {}),
      },
      { entryPoint: 'slack' }
    );
  });

  it.each([
    ['a plain question', 'why is checkout slow'],
    ['a keyword that is not leading', 'please investigate checkout'],
    ['a mention without the keyword', '@elastic why is x slow'],
    ['a longer word after a mention', '@elastic investigated x'],
    ['a keyword only in thread context', '@elastic why is x slow\n\ninvestigate this'],
    ['a keyword on the line after the mention', '@elastic\n\ninvestigate x'],
    ['a longer word', 'investigated checkout'],
    ['an empty mention', ''],
  ])('leaves %s to the origin lookup', async (_name, input) => {
    const { run, open } = setup();

    await expect(run(input)).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it('leaves the mention alone when investigations are not available in the space', async () => {
    const { run, open } = setup({ available: false });

    await expect(run('investigate checkout')).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it('leaves a non-Slack origin alone', async () => {
    const { run, open } = setup();

    await expect(
      run('investigate checkout', {
        ...origin,
        type: 'teams' as unknown as ConversationOriginType,
      })
    ).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    ['opened', true, true],
    ['continued', false, false],
  ] as const)(
    'for a %s investigation reports the started telemetry: %s, and returns a release: %s',
    async (outcome, emits, hasRelease) => {
      const release = jest.fn();
      const { run, telemetry } = setup({
        open: jest.fn().mockResolvedValue({
          investigationId: 'inv-1',
          outcome,
          startedEvent,
          ...(emits ? { release } : {}),
        }),
      });

      const resolved = await run('investigate checkout');

      expect(Boolean(resolved?.release)).toBe(hasRelease);
      if (emits) {
        expect(telemetry.reportInvestigationStarted).toHaveBeenCalledWith(startedEvent);
        await resolved?.release?.();
        expect(release).toHaveBeenCalledTimes(1);
      } else {
        expect(telemetry.reportInvestigationStarted).not.toHaveBeenCalled();
      }
    }
  );

  it('leaves the mention an Ask when the caller lacks agentBuilder:write', async () => {
    const { run, open } = setup({ hasWritePrivilege: false });

    await expect(run('investigate checkout')).resolves.toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    [
      'quota denied',
      new InvestigationQuotaDeniedError('manual'),
      429,
      (error: Error) => {
        expect((error as Boom).output.headers[USER_FACING_ERROR_HEADER]).toBe('true');
        expect(error.message).toContain('An admin can raise it in [nightshift settings](https://');
      },
    ],
    ['unavailable', new InvestigationUnavailableError('unavailable'), 503, () => {}],
    [
      'forbidden',
      Object.assign(new Error('forbidden'), { name: 'InvestigationsForbiddenError' }),
      403,
      () => {},
    ],
  ])(
    'refuses with the mapped status when open fails as %s',
    async (_name, failure, status, extra) => {
      const { run } = setup({ open: jest.fn().mockRejectedValue(failure) });

      const error = await run('investigate checkout').catch((e) => e);

      expect(isBoom(error) ? error.output.statusCode : error.meta.statusCode).toBe(status);
      extra(error);
    }
  );
});
