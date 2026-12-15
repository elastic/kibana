/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getNightshiftRoleName,
  getNightshiftServiceAccountName,
  type NightshiftServiceAccountIds,
  type NightshiftServiceAccountKind,
} from './service_account';

/** Lists and creates service accounts, and reads roles: `/internal/security/service_account`. */
export const SECURITY_SERVICE_ACCOUNT_URL = '/internal/security/service_account';
/** Reads a role by name, which on Serverless also finds predefined roles hidden from the listing. */
export const getSecurityRoleUrl = (roleName: string): string =>
  `/api/security/role/${encodeURIComponent(roleName)}`;
export const SECURITY_ROLE_API_VERSION = '2023-10-31';

/** An account as `GET /internal/security/service_account` lists it. */
export interface ListedServiceAccount {
  id: string;
  /** Absent on UIAM, whose accounts have only a full name. */
  name?: string;
  fullName?: string;
  /** Role names the account holds. Both backends report them on the listing. */
  roles: string[];
  enabled: boolean;
  assumable: boolean;
}

/** One page of `GET /internal/security/service_account`. */
export interface ListedServiceAccountsPage {
  serviceAccounts: ListedServiceAccount[];
  nextPage?: string;
}

/**
 * How the caller talks to the security APIs: the browser's `http` and core's service accounts
 * client in the app, Kibana's HTTP API in tests and evals. Every call acts as the current user,
 * who needs `manage_security`.
 */
export interface NightshiftServiceAccountsApi {
  listServiceAccounts: (query: {
    limit: number;
    after?: string;
  }) => Promise<ListedServiceAccountsPage>;
  /** False when the role does not exist. */
  roleExists: (roleName: string) => Promise<boolean>;
  createServiceAccount: (params: {
    name: string;
    /** The name UIAM keeps, and the one people read. Sent with the same value as `name`. */
    fullName: string;
    description: string;
    roles: string[];
  }) => Promise<{ id: string }>;
  /** Whether a create failed because an account with the name exists (stateful only). */
  isConflict: (error: unknown) => boolean;
}

/**
 * {@link NightshiftServiceAccountsApi} over a Kibana HTTP client, for tests and evals that set a
 * space up through the API. `request` resolves to the response body and rejects on an error
 * status, which `getStatus` reads.
 */
export const createHttpServiceAccountsApi = ({
  request,
  getStatus,
}: {
  request: <T>(
    path: string,
    options: {
      method: 'GET' | 'POST';
      query?: Record<string, string | number>;
      body?: string;
      version?: string;
    }
  ) => Promise<T>;
  getStatus: (error: unknown) => number | undefined;
}): NightshiftServiceAccountsApi => ({
  listServiceAccounts: (query) =>
    request<ListedServiceAccountsPage>(SECURITY_SERVICE_ACCOUNT_URL, { method: 'GET', query }),
  roleExists: async (roleName) => {
    try {
      await request(getSecurityRoleUrl(roleName), {
        method: 'GET',
        version: SECURITY_ROLE_API_VERSION,
      });
      return true;
    } catch (error) {
      if (getStatus(error) === 404) return false;
      throw error;
    }
  },
  createServiceAccount: (params) =>
    request<{ id: string }>(SECURITY_SERVICE_ACCOUNT_URL, {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  isConflict: (error) => getStatus(error) === 409,
});

export type NightshiftServiceAccountSetupErrorCode =
  /** The deployment lacks the role the account must hold. */
  | 'role_missing'
  /** An account with the name exists, but it does not hold the role Nightshift needs. */
  | 'role_mismatch'
  /** An account with the name exists, but Kibana cannot run as it. */
  | 'account_unusable';

/** Why the accounts could not be found or created, for the caller to explain. */
export class NightshiftServiceAccountSetupError extends Error {
  constructor(
    public readonly code: NightshiftServiceAccountSetupErrorCode,
    public readonly details: { kind: NightshiftServiceAccountKind; name: string; role: string }
  ) {
    super(
      {
        role_missing: `The role [${details.role}] for the nightshift service account [${details.name}] does not exist.`,
        role_mismatch: `The service account [${details.name}] exists, but does not hold the role [${details.role}].`,
        account_unusable: `The service account [${details.name}] exists, but Kibana cannot run as it.`,
      }[code]
    );
    this.name = 'NightshiftServiceAccountSetupError';
  }
}

const LIST_PAGE_SIZE = 100;

const DESCRIPTION: Record<NightshiftServiceAccountKind, string> = {
  agent: 'Runs nightshift investigations, their sandbox tools and learning hooks.',
  automations: 'Runs nightshift automations, which start investigations.',
  detection: 'Runs the nightshift detection engine.',
};

const listAll = async (api: NightshiftServiceAccountsApi): Promise<ListedServiceAccount[]> => {
  const accounts: ListedServiceAccount[] = [];
  let after: string | undefined;
  do {
    const page = await api.listServiceAccounts({
      limit: LIST_PAGE_SIZE,
      ...(after ? { after } : {}),
    });
    accounts.push(...page.serviceAccounts);
    after = page.nextPage;
  } while (after);
  return accounts;
};

const isUsable = ({ enabled, assumable }: ListedServiceAccount) => enabled && assumable;

const holdsRole = ({ roles }: ListedServiceAccount, role: string) => (roles ?? []).includes(role);

/**
 * The account to reuse for a kind. Only an account that holds the kind's role will do: a name is
 * not a privilege, and an account named after Nightshift but holding something else would run
 * investigations with the wrong privileges. UIAM allows several accounts with one name, so this
 * also picks the right one among them, preferring one Kibana can run as.
 */
const findForRole = (accounts: ListedServiceAccount[], name: string, role: string) => {
  const named = accounts.filter((account) => (account.name ?? account.fullName) === name);
  const matching = named.filter((account) => holdsRole(account, role));
  return {
    account: matching.find(isUsable) ?? matching[0],
    /** An account took the name, but none of them holds the role. */
    nameTaken: named.length > 0,
  };
};

/**
 * The account to use for a kind, found among the already listed `accounts` or created with its
 * role as the current user. An existing account is reused, never changed, so setting up a second
 * space reuses the account of the first.
 */
const ensureFromListed = async (
  api: NightshiftServiceAccountsApi,
  {
    accounts,
    kind,
    isServerless,
  }: { accounts: ListedServiceAccount[]; kind: NightshiftServiceAccountKind; isServerless: boolean }
): Promise<string> => {
  const name = getNightshiftServiceAccountName(kind);
  const role = getNightshiftRoleName(kind, { isServerless });
  const toId = (account: ListedServiceAccount): string => {
    if (!isUsable(account)) {
      throw new NightshiftServiceAccountSetupError('account_unusable', { kind, name, role });
    }
    return account.id;
  };

  const { account: existing, nameTaken } = findForRole(accounts, name, role);
  if (existing) return toId(existing);
  if (nameTaken) {
    throw new NightshiftServiceAccountSetupError('role_mismatch', { kind, name, role });
  }

  if (!(await api.roleExists(role))) {
    throw new NightshiftServiceAccountSetupError('role_missing', { kind, name, role });
  }
  try {
    const { id } = await api.createServiceAccount({
      name,
      fullName: name,
      description: `${DESCRIPTION[kind]} Created by Nightshift.`,
      roles: [role],
    });
    return id;
  } catch (error) {
    // Created concurrently (a name is unique on stateful), for example from another space.
    if (!api.isConflict(error)) throw error;
    const { account: concurrent } = findForRole(await listAll(api), name, role);
    if (!concurrent) throw error;
    return toId(concurrent);
  }
};

/**
 * Finds the deployment's Nightshift service account of one kind by name, or creates it with its
 * role, as the current user. Returns the id the backend assigned.
 *
 * Throws a {@link NightshiftServiceAccountSetupError} when the account cannot be used or its role
 * is missing, and the API's own error otherwise.
 */
export const ensureNightshiftServiceAccount = async (
  api: NightshiftServiceAccountsApi,
  { kind, isServerless }: { kind: NightshiftServiceAccountKind; isServerless: boolean }
): Promise<string> => ensureFromListed(api, { accounts: await listAll(api), kind, isServerless });

/**
 * Finds the deployment's Nightshift service accounts by name, and creates the missing ones with
 * their roles, as the current user. Returns the ids the backend assigned. The accounts are listed
 * once for both kinds. The detection account is not part of it, see
 * {@link ensureNightshiftServiceAccount}.
 *
 * Throws a {@link NightshiftServiceAccountSetupError} when an account cannot be used or its role
 * is missing, and the API's own error otherwise.
 */
export const ensureNightshiftServiceAccounts = async (
  api: NightshiftServiceAccountsApi,
  { isServerless }: { isServerless: boolean }
): Promise<NightshiftServiceAccountIds> => {
  const accounts = await listAll(api);
  return {
    agent: await ensureFromListed(api, { accounts, kind: 'agent', isServerless }),
    automations: await ensureFromListed(api, { accounts, kind: 'automations', isServerless }),
  };
};
