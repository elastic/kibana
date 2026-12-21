/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  loadConfigurationBody,
  requireLoadSuccess,
  requireSetting,
  rpcRequest,
  setting,
} from './client';
import { DEFAULT_ADDRESS_BOOK } from './constants';
import {
  getConfigurationBody,
  otherSetsReferencing,
  readAddressBook,
  subtreePath,
  type AddressBookView,
} from './junos_config';
import {
  BlockIpInputSchema,
  canonicalPrefix,
  MAX_NAME_LENGTH,
  UnblockIpInputSchema,
  type BlockIpInput,
  type UnblockIpInput,
} from './types';

const ADDRESS_BOOK_SUBTREE = subtreePath(['security', 'address-book']);

/**
 * The address entry name the address set holds. It is derived from the address: characters outside
 * letters, digits, dashes and underscores become underscores. A derived name that would not start
 * with a letter or a digit, which happens for an IPv6 address such as ::1, is prefixed with `ip`,
 * because the device refuses a name that starts with a separator.
 */
export const addressEntryName = (ipAddress: string): string => {
  const replaced = ipAddress.replace(/[^A-Za-z0-9_-]/g, '_');
  const name = /^[A-Za-z0-9]/.test(replaced) ? replaced : `ip${replaced}`;
  return name.slice(0, MAX_NAME_LENGTH);
};

/**
 * The address sets the direction names, decided before anything reaches the device. The
 * destination side always comes from the connector settings, because it is the set an existing
 * deny security policy references on its destination side; the connector never changes which side
 * a policy matches on.
 */
const targetSets = (
  ctx: ActionContext,
  action: string,
  input: { direction: 'source' | 'destination' | 'both'; addressSetName?: string }
): string[] => {
  if (input.direction === 'destination' && input.addressSetName !== undefined) {
    throw new Error(
      `Juniper SRX ${action}: addressSetName names the source-side address set, and direction destination has no source side. Remove addressSetName, or set the destination address set in the connector settings.`
    );
  }
  const destination = () =>
    requireSetting(
      ctx,
      action,
      'destinationAddressSetName',
      `destination-side containment address set (direction ${input.direction} needs it)`
    );
  if (input.direction === 'destination') return [destination()];
  const source =
    input.addressSetName ??
    requireSetting(ctx, action, 'addressSetName', 'source-side containment address set');
  return input.direction === 'source' ? [source] : [source, destination()];
};

/**
 * Reads the address book the action is about to change. User decision D2 asks the connector to
 * fail clearly when the address set or the address book is missing: a bare set statement would
 * create a missing object silently, so this one lookup is what makes that promise true. It also
 * shows whether the address is already a member, and which other sets reference the entry.
 */
const readBook = async (
  ctx: ActionContext,
  action: string,
  bookName: string,
  sets: string[]
): Promise<AddressBookView> => {
  const answer = await rpcRequest(ctx, {
    action,
    json: true,
    body: getConfigurationBody({
      database: 'candidate',
      format: 'json',
      subtree: ADDRESS_BOOK_SUBTREE,
    }),
  });
  const book = readAddressBook(answer, bookName);
  if (book === undefined) {
    throw new Error(
      `Juniper SRX ${action}: address book "${bookName}" does not exist on the device. The connector never creates it; create it on the device or name another book.`
    );
  }
  for (const set of sets) {
    if (!book.sets.has(set)) {
      throw new Error(
        `Juniper SRX ${action}: address set "${set}" does not exist in address book "${bookName}". An existing deny security policy must already reference it; the connector never creates it.`
      );
    }
  }
  return book;
};

/**
 * Refuses an existing entry of the derived name that does not hold exactly the requested prefix.
 * An entry with no ip-prefix (a dns-name, range or wildcard entry) holds a different address, so a
 * missing prefix is a conflict as well. Both actions use it, so neither adds to nor deletes an
 * entry that is somebody else's.
 */
const requireSamePrefix = (
  view: AddressBookView,
  action: string,
  book: string,
  addressName: string,
  address: string
): void => {
  if (!view.addresses.has(addressName)) return;
  const stored = view.addresses.get(addressName);
  if (stored !== undefined && canonicalPrefix(stored) === address) return;
  throw new Error(
    `Juniper SRX ${action}: address entry "${addressName}" already exists in address book "${book}" and ${
      stored === undefined
        ? `holds no ip-prefix (it is a dns-name, range or wildcard entry), not ${address}`
        : `holds ${stored}, not ${address}`
    }. Remove or rename that entry on the device first.`
  );
};

const bookName = (ctx: ActionContext, override?: string): string =>
  override ?? setting(ctx, 'addressBookName') ?? DEFAULT_ADDRESS_BOOK;

export const addressActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage a block for an IP address or prefix on the SRX. Adds an address entry to the security address book and makes it a member of the containment address set that an existing deny security policy references. Nothing is enforced until the candidate configuration is committed, which this connector does not offer to agents, and that commit publishes the whole candidate configuration of the device. The connector never creates the address set or the deny policy. A single address is staged as its /32 prefix (/128 for IPv6), the form the device stores, so a bare address and the same address with that prefix are one entry and a repeat call stages nothing. An existing entry of the derived name that holds another prefix, or no ip-prefix at all, is refused. Sends one configuration request, preceded by one lookup that reads the address book so a missing address set is reported instead of created. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the derived address entry name, the address sets, the statements staged and an outcome of staged or alreadyPresent.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) => {
      const action = 'blockIp';
      const sets = targetSets(ctx, action, input);
      const book = bookName(ctx, input.addressBookName);
      // The device stores every entry as a prefix, so naming, writing and comparing all use that
      // one form: a bare address and its /32 are the same entry and a repeat call is a no-op.
      const address = canonicalPrefix(input.ipAddress);
      const addressName = addressEntryName(address);
      const view = await readBook(ctx, action, book, sets);

      requireSamePrefix(view, action, book, addressName, address);

      const missing = sets.filter((set) => view.sets.get(set)?.has(addressName) !== true);
      if (missing.length === 0) {
        return {
          staged: false,
          outcome: 'alreadyPresent',
          addressName,
          addressSets: sets,
          statements: [],
          committed: false,
        };
      }

      const statements = [
        ...(view.addresses.has(addressName)
          ? []
          : [`set security address-book ${book} address ${addressName} ${address}`]),
        ...missing.map(
          (set) => `set security address-book ${book} address-set ${set} address ${addressName}`
        ),
      ];
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        addressName,
        addressSets: sets,
        statements,
        committed: false,
      };
    },
  },

  unblockIp: {
    isTool: true,
    scope: 'destroy',
    description:
      'Stage the removal of an IP address or prefix from the containment address set. Removes the set membership only. The address entry itself is always left on the device, because the connector cannot tell an entry it created from one an administrator created under the same derived name, and a security policy or a NAT rule can reference an entry without the address book showing it. Nothing changes until the candidate configuration is committed, which this connector does not offer to agents. An existing entry of the derived name that holds another prefix, or no ip-prefix at all, is refused, so an entry that is not this address is never deleted. Sends one configuration request, preceded by one lookup that reads the address book. If the device does not confirm the load, the action fails with an error that names what was sent and what the device answered, and never reports staged. Returns the address entry name, whether the entry was removed, the sets that still reference it and an outcome of staged or alreadyAbsent.',
    input: UnblockIpInputSchema,
    handler: async (ctx, input: UnblockIpInput) => {
      const action = 'unblockIp';
      const sets = targetSets(ctx, action, input);
      const book = bookName(ctx, input.addressBookName);
      // Same entry name as blockIp derives, so a block staged for a bare address is undone by it.
      const address = canonicalPrefix(input.ipAddress);
      const addressName = addressEntryName(address);
      const view = await readBook(ctx, action, book, sets);
      requireSamePrefix(view, action, book, addressName, address);

      const memberOf = sets.filter((set) => view.sets.get(set)?.has(addressName) === true);
      if (memberOf.length === 0) {
        return {
          staged: false,
          outcome: 'alreadyAbsent',
          addressName,
          addressEntryDeleted: false,
          referencedBy: otherSetsReferencing(view, addressName, []),
          statements: [],
          committed: false,
        };
      }

      const referencedBy = otherSetsReferencing(view, addressName, memberOf);
      // Only the set membership is removed. The address entry itself is left on the device: the
      // connector cannot tell an entry it created from one an administrator created under the same
      // derived name, and an entry can also be referenced by a security policy or a NAT rule, which
      // the address book does not show. Deleting it could break the next commit for everyone on the
      // device, while an unused entry is harmless.
      const statements = memberOf.map(
        (set) => `delete security address-book ${book} address-set ${set} address ${addressName}`
      );
      const written = await rpcRequest(ctx, { action, body: loadConfigurationBody(statements) });
      requireLoadSuccess(action, written, statements);
      return {
        staged: true,
        outcome: 'staged',
        addressName,
        addressEntryDeleted: false,
        referencedBy,
        statements,
        committed: false,
      };
    },
  },
};
