/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { coreMock } from '@kbn/core/server/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { EmailChannelService, defaultEmailMessage } from './email_channel';
import type { NotificationDocument } from '../../common/types';

const document = {
  notification_id: 'inference:modelStatus:m:eol',
  namespace: 'inference',
  type: 'modelStatus',
  title: 'Model is end-of-life',
  severity: 'error',
  profile_uid: ['u1'],
  cta: { link: '/app/models', linkText: 'View model' },
  '@timestamp': '2026-01-01T00:00:00.000Z',
} as NotificationDocument;

const setup = ({
  enabled = true,
  available = true,
  withNotifications = true,
}: {
  enabled?: boolean;
  available?: boolean;
  withNotifications?: boolean;
} = {}) => {
  const core = coreMock.createStart();
  core.featureFlags.getBooleanValue$.mockReturnValue(of(enabled));
  const userProfile = {
    bulkGet: jest
      .fn()
      .mockResolvedValue([
        { user: { email: 'u1@example.com' } },
        { user: { username: 'noemail' } },
      ]),
  };
  const sendHTMLEmail = jest.fn().mockResolvedValue(undefined);
  const sendPlainTextEmail = jest.fn().mockResolvedValue(undefined);
  const notifications = {
    isEmailServiceAvailable: () => available,
    getEmailService: () => ({ sendHTMLEmail, sendPlainTextEmail }),
  };
  const logger = loggingSystemMock.createLogger();
  const service = new EmailChannelService(
    core.featureFlags,
    { basePath: { publicBaseUrl: 'https://kb.example.com' } } as never,
    userProfile as never,
    logger,
    withNotifications ? (notifications as never) : undefined
  );
  return { service, userProfile, sendHTMLEmail, sendPlainTextEmail, logger };
};

describe('EmailChannelService', () => {
  it('sends to literal addresses with title and link defaults', async () => {
    const { service, sendPlainTextEmail, userProfile } = setup();

    await service.send({ type: 'email', to: ['a@example.com', ' a@example.com '] }, document);

    expect(userProfile.bulkGet).not.toHaveBeenCalled();
    expect(sendPlainTextEmail).toHaveBeenCalledWith({
      to: ['a@example.com'],
      subject: 'Model is end-of-life',
      message: 'Model is end-of-life\r\n\r\nView model: https://kb.example.com/app/models',
    });
  });

  it('resolves channel profile_uid to emails and drops profiles without one', async () => {
    const { service, sendPlainTextEmail, userProfile } = setup();

    await service.send({ type: 'email', profile_uid: ['u1', 'u2'], subject: 'Hi' }, document);

    expect(userProfile.bulkGet).toHaveBeenCalledWith({
      uids: new Set(['u1', 'u2']),
    });
    expect(sendPlainTextEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['u1@example.com'], subject: 'Hi' })
    );
  });

  it("falls back to the notification's profile_uid when the channel names no recipients", async () => {
    const { service, userProfile } = setup();

    await service.send({ type: 'email' }, document);

    expect(userProfile.bulkGet).toHaveBeenCalledWith({ uids: new Set(['u1']) });
  });

  it('uses the HTML email when messageHTML is provided', async () => {
    const { service, sendHTMLEmail, sendPlainTextEmail } = setup();

    await service.send(
      { type: 'email', to: ['a@example.com'], messageHTML: '<b>hi</b>' },
      document
    );

    expect(sendHTMLEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['a@example.com'], messageHTML: '<b>hi</b>' })
    );
    expect(sendPlainTextEmail).not.toHaveBeenCalled();
  });

  it('does nothing when the flag is off', async () => {
    const { service, sendHTMLEmail, sendPlainTextEmail } = setup({ enabled: false });
    await service.send({ type: 'email', to: ['a@example.com'] }, document);
    expect(sendHTMLEmail).not.toHaveBeenCalled();
    expect(sendPlainTextEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['unavailable', { available: false }],
    ['absent', { withNotifications: false }],
  ])('warns and skips when the email service is %s', async (_n, opts) => {
    const { service, sendHTMLEmail, logger } = setup(opts);
    await service.send({ type: 'email', to: ['a@example.com'] }, document);
    expect(sendHTMLEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('skips when no recipient resolves', async () => {
    const { service, sendHTMLEmail } = setup();
    await service.send({ type: 'email' }, { ...document, profile_uid: undefined });
    expect(sendHTMLEmail).not.toHaveBeenCalled();
  });

  it('swallows send errors', async () => {
    const { service, sendPlainTextEmail, logger } = setup();
    sendPlainTextEmail.mockRejectedValue(new Error('smtp down'));
    await expect(
      service.send({ type: 'email', to: ['a@example.com'] }, document)
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('smtp down'));
  });
});

describe('defaultEmailMessage', () => {
  it('omits the link without a public base url', () => {
    expect(defaultEmailMessage(document)).toBe('Model is end-of-life');
  });
});
