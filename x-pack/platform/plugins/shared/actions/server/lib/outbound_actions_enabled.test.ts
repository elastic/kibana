/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  OUTBOUND_ACTIONS_DISABLED_MESSAGE,
  getPreconfiguredOutboundConfigError,
  hasIgnoredOutboundKey,
  isOutboundActionsDisabledInConfig,
} from './outbound_actions_enabled';

jest.mock('@kbn/connector-specs', () => {
  const actual = jest.requireActual('@kbn/connector-specs');
  return {
    ...actual,
    connectorTypeIsDual: jest.fn((actionTypeId: string) => actionTypeId === '.dual'),
  };
});

describe('OUTBOUND_ACTIONS_DISABLED_MESSAGE', () => {
  it('tells the user how to fix it', () => {
    expect(OUTBOUND_ACTIONS_DISABLED_MESSAGE).toBe(
      'Outbound actions are turned off for this connector. Turn them on to run or test actions.'
    );
  });
});

describe('isOutboundActionsDisabledInConfig', () => {
  it('is true only for a dual type with the key false', () => {
    expect(
      isOutboundActionsDisabledInConfig({
        actionTypeId: '.dual',
        config: { outboundEnabled: false },
      })
    ).toBe(true);
    expect(isOutboundActionsDisabledInConfig({ actionTypeId: '.dual', config: {} })).toBe(false);
    expect(isOutboundActionsDisabledInConfig({ actionTypeId: '.dual', config: undefined })).toBe(
      false
    );
    expect(
      isOutboundActionsDisabledInConfig({
        actionTypeId: '.dual',
        config: { outboundEnabled: true },
      })
    ).toBe(false);
  });

  it('ignores the key on a type that is not dual', () => {
    expect(
      isOutboundActionsDisabledInConfig({
        actionTypeId: '.slack',
        config: { outboundEnabled: false },
      })
    ).toBe(false);
  });
});

describe('getPreconfiguredOutboundConfigError', () => {
  it('is valid when the key is missing', () => {
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.dual',
        config: {},
        isInboundEventsEnabled: false,
      })
    ).toBeUndefined();
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.slack',
        config: {},
        isInboundEventsEnabled: false,
      })
    ).toBeUndefined();
  });

  it('is valid when the key is set on a type that is not dual, because the key is ignored', () => {
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.slack',
        config: { outboundEnabled: true },
        isInboundEventsEnabled: false,
      })
    ).toBeUndefined();
  });

  it('is an error when the key is not a boolean', () => {
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.dual',
        config: { outboundEnabled: 'false' },
        isInboundEventsEnabled: true,
      })
    ).toMatch(/must be a boolean/);
  });

  it('is an error when false leaves both directions off', () => {
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.dual',
        config: { outboundEnabled: false },
        isInboundEventsEnabled: false,
      })
    ).toMatch(/both inbound events and outbound actions turned off/);
  });

  it('is valid when false and inbound is on, or when true', () => {
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.dual',
        config: { outboundEnabled: false },
        isInboundEventsEnabled: true,
      })
    ).toBeUndefined();
    expect(
      getPreconfiguredOutboundConfigError({
        actionTypeId: '.dual',
        config: { outboundEnabled: true },
        isInboundEventsEnabled: false,
      })
    ).toBeUndefined();
  });
});

describe('hasIgnoredOutboundKey', () => {
  it('is true when a type that is not dual sets the key', () => {
    expect(
      hasIgnoredOutboundKey({ actionTypeId: '.slack', config: { outboundEnabled: false } })
    ).toBe(true);
  });

  it('is false for a type that is not dual without the key', () => {
    expect(hasIgnoredOutboundKey({ actionTypeId: '.slack', config: {} })).toBe(false);
    expect(hasIgnoredOutboundKey({ actionTypeId: '.slack', config: undefined })).toBe(false);
  });

  it('is false for a dual type', () => {
    expect(
      hasIgnoredOutboundKey({ actionTypeId: '.dual', config: { outboundEnabled: false } })
    ).toBe(false);
  });
});
