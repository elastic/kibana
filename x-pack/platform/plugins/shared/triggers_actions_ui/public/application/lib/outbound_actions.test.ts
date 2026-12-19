/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getOutboundSubmitValues,
  isOutboundActionsEnabledPayload,
  isSavingWithNoDirectionOn,
} from './outbound_actions';

const DUAL_TYPE = '.slack2';
const NON_DUAL_TYPE = '.server-log';

describe('isOutboundActionsEnabledPayload', () => {
  it('sends true for a dual connector when the switch is on', () => {
    expect(isOutboundActionsEnabledPayload(DUAL_TYPE, true, true)).toEqual({
      isOutboundActionsEnabled: true,
    });
  });

  it('sends false for a dual connector when the switch is off', () => {
    expect(isOutboundActionsEnabledPayload(DUAL_TYPE, false, true)).toEqual({
      isOutboundActionsEnabled: false,
    });
  });

  it('treats an unset switch as on', () => {
    expect(isOutboundActionsEnabledPayload(DUAL_TYPE, undefined, true)).toEqual({
      isOutboundActionsEnabled: true,
    });
  });

  it('sends nothing when the cluster inbound switch is off', () => {
    expect(isOutboundActionsEnabledPayload(DUAL_TYPE, false, false)).toEqual({});
  });

  it('sends nothing for a connector type that is not dual', () => {
    expect(isOutboundActionsEnabledPayload(NON_DUAL_TYPE, false, true)).toEqual({});
  });
});

describe('getOutboundSubmitValues', () => {
  const formConfig = { authType: 'bearer' };
  const formSecrets = { token: 'secret' };
  const savedConfig = { authType: 'bearer', selectedActions: ['chat.postMessage'] };

  it('sends the form config and secrets when outbound is on', () => {
    expect(
      getOutboundSubmitValues({
        isOutboundActionsEnabled: true,
        formConfig,
        formSecrets,
        savedConfig,
      })
    ).toEqual({ config: formConfig, secrets: formSecrets });
  });

  it('treats an unset switch as on', () => {
    expect(
      getOutboundSubmitValues({
        isOutboundActionsEnabled: undefined,
        formConfig,
        formSecrets,
        savedConfig,
      })
    ).toEqual({ config: formConfig, secrets: formSecrets });
  });

  it('sends the saved config and no secrets when outbound is off', () => {
    expect(
      getOutboundSubmitValues({
        isOutboundActionsEnabled: false,
        formConfig,
        formSecrets,
        savedConfig,
      })
    ).toEqual({ config: savedConfig, secrets: {} });
  });

  it('sends an empty config when outbound is off on create, where nothing is saved yet', () => {
    expect(
      getOutboundSubmitValues({ isOutboundActionsEnabled: false, formConfig, formSecrets })
    ).toEqual({ config: {}, secrets: {} });
  });

  it('falls back to empty values when the form has none', () => {
    expect(
      getOutboundSubmitValues({
        isOutboundActionsEnabled: true,
        formConfig: undefined,
        formSecrets: undefined,
      })
    ).toEqual({ config: {}, secrets: {} });
  });
});

describe('isSavingWithNoDirectionOn', () => {
  const base = {
    actionTypeId: DUAL_TYPE,
    isInboundEventsEnabled: false,
    isOutboundActionsEnabled: false,
    isClusterInboundEventsEnabled: true,
    wasOffInBothDirections: false,
  };

  it('is true for a dual connector saved with both directions off', () => {
    expect(isSavingWithNoDirectionOn(base)).toBe(true);
  });

  it('is true when the inbound value is unset and outbound is off', () => {
    expect(isSavingWithNoDirectionOn({ ...base, isInboundEventsEnabled: undefined })).toBe(true);
  });

  it('is false when receive events is on', () => {
    expect(isSavingWithNoDirectionOn({ ...base, isInboundEventsEnabled: true })).toBe(false);
  });

  it('is false when run actions is on', () => {
    expect(isSavingWithNoDirectionOn({ ...base, isOutboundActionsEnabled: true })).toBe(false);
  });

  it('is false when run actions is unset, which counts as on', () => {
    expect(isSavingWithNoDirectionOn({ ...base, isOutboundActionsEnabled: undefined })).toBe(false);
  });

  it('is false for a connector that already loaded off in both directions', () => {
    expect(isSavingWithNoDirectionOn({ ...base, wasOffInBothDirections: true })).toBe(false);
  });

  it('is false when the cluster inbound switch is off', () => {
    expect(isSavingWithNoDirectionOn({ ...base, isClusterInboundEventsEnabled: false })).toBe(
      false
    );
  });

  it('is false for a connector type that is not dual', () => {
    expect(isSavingWithNoDirectionOn({ ...base, actionTypeId: NON_DUAL_TYPE })).toBe(false);
  });
});
