/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { loadConfigurationBody, requireSetting, rpcRequest, setting } from './client';
import { DEFAULT_ADDRESS_BOOK } from './constants';
import {
  BlockIpInputSchema,
  canonicalPrefix,
  MAX_NAME_LENGTH,
  UnblockIpInputSchema,
  type BlockIpInput,
  type UnblockIpInput,
} from './types';

/**
 * The address entry name, derived from the address: characters other than letters, digits, dashes
 * and underscores become underscores, and a name that would not start with a letter or a digit
 * (an IPv6 address such as ::1) gets an `ip` prefix, because the device refuses it otherwise.
 */
export const addressEntryName = (ipAddress: string): string => {
  const replaced = ipAddress.replace(/[^A-Za-z0-9_-]/g, '_');
  const name = /^[A-Za-z0-9]/.test(replaced) ? replaced : `ip${replaced}`;
  return name.slice(0, MAX_NAME_LENGTH);
};

/** The address sets the direction names: the source side from the call or the settings. */
const targetSets = (
  ctx: ActionContext,
  action: string,
  input: { direction: 'source' | 'destination' | 'both'; addressSetName?: string }
): string[] => {
  const source = () =>
    input.addressSetName ??
    requireSetting(ctx, action, 'addressSetName', 'source-side containment address set');
  const destination = () =>
    requireSetting(
      ctx,
      action,
      'destinationAddressSetName',
      'destination-side containment address set'
    );
  if (input.direction === 'source') return [source()];
  if (input.direction === 'destination') return [destination()];
  return [source(), destination()];
};

const bookName = (ctx: ActionContext, override?: string): string =>
  override ?? setting(ctx, 'addressBookName') ?? DEFAULT_ADDRESS_BOOK;

export const addressActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage a block for an IP address or prefix: adds an address entry named after the address to the address book and makes it a member of the containment address set that a deny security policy references. A single address is staged as its /32 prefix (/128 for IPv6). An existing address entry with the derived name gets that prefix, so do not give other entries such names. Nothing is enforced until the candidate configuration is committed, which this connector does not offer to agents. The address set must already be referenced by a deny policy: the device creates a set that does not exist, and such a set blocks nothing. Sends one request. Returns the address entry name, the address sets, the statements staged and any warnings from the device.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const action = 'blockIp';
      const sets = targetSets(ctx, action, input);
      const book = bookName(ctx, input.addressBookName);
      const address = canonicalPrefix(input.ipAddress);
      const addressName = addressEntryName(address);
      const statements = [
        `set security address-book ${book} address ${addressName} ${address}`,
        ...sets.map(
          (set) => `set security address-book ${book} address-set ${set} address ${addressName}`
        ),
      ];
      const reply = await rpcRequest(ctx, action, loadConfigurationBody(statements));
      return { addressName, addressSets: sets, statements, warnings: reply.warnings };
    },
  },

  unblockIp: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage the removal of an IP address or prefix from the containment address set. Removes the set membership only and leaves the address entry on the device, because a security policy or a NAT rule can still reference it. When the address is not a member, the device answers with a statement not found warning and nothing is staged. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. Sends one request. Returns the address entry name, the address sets, the statements staged and any warnings from the device.',
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) => {
      const action = 'unblockIp';
      const sets = targetSets(ctx, action, input);
      const book = bookName(ctx, input.addressBookName);
      const addressName = addressEntryName(canonicalPrefix(input.ipAddress));
      const statements = sets.map(
        (set) => `delete security address-book ${book} address-set ${set} address ${addressName}`
      );
      const reply = await rpcRequest(ctx, action, loadConfigurationBody(statements));
      return { addressName, addressSets: sets, statements, warnings: reply.warnings };
    },
  },
};
