/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { isNoSessionData, mntRequest, mntRoot, toArray } from './client';
import {
  GetSessionInputSchema,
  IpAddressSchema,
  ListActiveSessionsInputSchema,
  PsnHostnameSchema,
  ReauthenticateEndpointInputSchema,
  TerminateSessionInputSchema,
  type GetSessionInput,
  type ListActiveSessionsInput,
  type ReauthenticateEndpointInput,
  type TerminateSessionInput,
} from './types';

/** ISE reports a true or false result as text. */
const isTrue = (value: unknown): boolean => String(value).trim().toLowerCase() === 'true';

/**
 * ISE answers a change-of-authorization request with HTTP 200 and `<results>false</results>` when
 * the command did not run, so the result is checked here and a refused command fails the action.
 */
const coaRoot = (
  action: string,
  root: Record<string, unknown>,
  macAddress: string
): Record<string, unknown> => {
  if (!isTrue(root.results)) {
    throw new Error(
      `Cisco ISE ${action}: ISE did not run the change of authorization for ${macAddress} (results was not true).`
    );
  }
  return root;
};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

/**
 * A path part read from the session record, from the first of `fields` that holds a value. It must
 * pass the same check as the input it stands in for, so a value that would change the route is
 * never sent.
 */
const fromSession = (
  session: Record<string, unknown>,
  fields: string[],
  schema: typeof PsnHostnameSchema | typeof IpAddressSchema,
  { action, input }: { action: string; input: string }
): string => {
  const value = fields.map((field) => text(session[field])).find((v) => v !== undefined);
  if (value === undefined || !schema.safeParse(value).success) {
    throw new Error(
      `Cisco ISE ${action}: the session record has no usable ${fields.join(' or ')}. Give ${input} on the call instead.`
    );
  }
  return value;
};

/** Reads the session ISE holds for a MAC address, so the path parts of a command can be filled in. */
const lookupSession = async (
  ctx: ActionContext,
  action: string,
  macAddress: string,
  missing: string
): Promise<Record<string, unknown>> => {
  try {
    return mntRoot(await mntRequest(ctx, action, `/Session/MACAddress/${macAddress}`));
  } catch (error) {
    if (!isNoSessionData(error)) throw error;
    throw new Error(
      `Cisco ISE ${action}: ISE has no active session for ${macAddress}, so ${missing} cannot be looked up. Give ${missing} on the call, or check the address with getSession.`
    );
  }
};

export const sessionActions: ConnectorSpec['actions'] = {
  getSession: {
    isTool: true,
    scope: 'read',
    description:
      'Look up the active network session behind an IP or MAC address: who authenticated, the device, the network access device it came through and the policy service node that owns it. Returns found false, not an error, when ISE has no session for the address.',
    input: GetSessionInputSchema,
    handler: async (ctx, input: GetSessionInput) => {
      // Addresses are validated as an IP or a MAC, so each is one safe path segment as given.
      const path =
        input.ip === undefined
          ? `/Session/MACAddress/${input.macAddress}`
          : `/Session/EndPointIPAddress/${input.ip}`;
      try {
        return { found: true, session: mntRoot(await mntRequest(ctx, 'getSession', path)) };
      } catch (error) {
        if (isNoSessionData(error)) return { found: false, session: null };
        throw error;
      }
    },
  },

  listActiveSessions: {
    isTool: true,
    scope: 'read',
    description:
      'List the sessions that are active on the monitoring node, up to maxItems. ISE sends the whole list in one answer and takes no page parameter, so raise maxItems only when the full picture is needed. Returns the count ISE reported, the sessions and whether the list was cut.',
    input: ListActiveSessionsInputSchema,
    handler: async (ctx, input: ListActiveSessionsInput) => {
      const root = mntRoot(await mntRequest(ctx, 'listActiveSessions', '/Session/ActiveList'));
      const sessions = toArray(root.activeSession);
      const reported = Number(root.noOfActiveSession);
      return {
        count: Number.isFinite(reported) ? reported : sessions.length,
        sessions: sessions.slice(0, input.maxItems),
        truncated: sessions.length > input.maxItems,
      };
    },
  },

  // Drops a device off the network, and one option keeps the switch port down until someone
  // re-enables it by hand, so it is not available to an agent on its own.
  terminateSession: {
    isTool: false,
    scope: 'destroy',
    description:
      'Disconnect an endpoint active session with a change-of-authorization request, optionally bouncing or shutting down the switch port. The policy service node, the network access device address and the endpoint address are read from the session when they are not given. Fails when ISE reports that the command did not run; otherwise returns the values it was sent.',
    input: TerminateSessionInputSchema,
    handler: async (ctx, input: TerminateSessionInput) => {
      const action = 'terminateSession';
      const needsLookup =
        input.psnHostname === undefined ||
        input.nasIp === undefined ||
        input.destinationIp === undefined;
      const session = needsLookup
        ? await lookupSession(ctx, action, input.macAddress, 'psnHostname, nasIp and destinationIp')
        : {};
      const psnHostname =
        input.psnHostname ??
        fromSession(session, ['acs_server'], PsnHostnameSchema, { action, input: 'psnHostname' });
      const nasIp =
        input.nasIp ??
        // A session ISE knows only from the authentication has no nas_ip_address; the network
        // access device address is then in device_ip_address.
        fromSession(session, ['nas_ip_address', 'device_ip_address'], IpAddressSchema, {
          action,
          input: 'nasIp',
        });
      const destinationIp =
        input.destinationIp ??
        fromSession(session, ['framed_ip_address'], IpAddressSchema, {
          action,
          input: 'destinationIp',
        });
      const root = coaRoot(
        action,
        mntRoot(
          await mntRequest(
            ctx,
            action,
            `/CoA/Disconnect/${psnHostname}/${input.macAddress}/${input.portOption}/${nasIp}/${destinationIp}`
          )
        ),
        input.macAddress
      );
      return {
        requestType: text(root.requestType) ?? null,
        macAddress: input.macAddress,
        psnHostname,
        portOption: input.portOption,
        nasIp,
        destinationIp,
      };
    },
  },

  // Interrupts a session and can change the access the endpoint is given, so it is not
  // available to an agent on its own.
  reauthenticateEndpoint: {
    isTool: false,
    scope: 'write',
    description:
      'Re-authenticate an endpoint active session with a change-of-authorization request, so a new access policy takes effect without disconnecting the device. The policy service node is read from the session when it is not given. Fails when ISE reports that the command did not run; otherwise returns the values it was sent.',
    input: ReauthenticateEndpointInputSchema,
    handler: async (ctx, input: ReauthenticateEndpointInput) => {
      const action = 'reauthenticateEndpoint';
      const session =
        input.psnHostname === undefined
          ? await lookupSession(ctx, action, input.macAddress, 'psnHostname')
          : {};
      const psnHostname =
        input.psnHostname ??
        fromSession(session, ['acs_server'], PsnHostnameSchema, { action, input: 'psnHostname' });
      const root = coaRoot(
        action,
        mntRoot(
          await mntRequest(
            ctx,
            action,
            `/CoA/Reauth/${psnHostname}/${input.macAddress}/${input.reauthType}`
          )
        ),
        input.macAddress
      );
      return {
        requestType: text(root.requestType) ?? null,
        macAddress: input.macAddress,
        psnHostname,
        reauthType: input.reauthType,
      };
    },
  },
};
