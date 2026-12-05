/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, HttpStart } from '@kbn/core/public';
import { isHttpFetchError } from '@kbn/core-http-browser';
import {
  RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME,
  RULE_AI_SEARCH_SERVICE_ACCOUNT_ROLE,
} from '../../../../../../common/detection_engine/rule_management/ai_search';
import * as i18n from './translations';

/** The internal route of the Security plugin that lists service accounts. */
const SERVICE_ACCOUNT_LIST_URL = '/internal/security/service_account';
const LIST_PAGE_SIZE = 100;

interface ServiceAccountEntry {
  id: string;
  name: string;
  enabled: boolean;
  assumable: boolean;
}

interface ListServiceAccountsResponse {
  serviceAccounts: ServiceAccountEntry[];
  nextPage?: string;
}

const listAccounts = async (http: HttpStart): Promise<ServiceAccountEntry[]> => {
  const accounts: ServiceAccountEntry[] = [];
  let after: string | undefined;
  do {
    const page: ListServiceAccountsResponse = await http.get(SERVICE_ACCOUNT_LIST_URL, {
      query: { limit: LIST_PAGE_SIZE, ...(after ? { after } : {}) },
    });
    accounts.push(...page.serviceAccounts);
    after = page.nextPage;
  } while (after);
  return accounts;
};

/** Several accounts can have one name: prefer one that Kibana can run as. */
const findUsable = (accounts: ServiceAccountEntry[]): string | undefined => {
  const matches = accounts.filter(({ name }) => name === RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME);
  if (matches.length === 0) {
    return undefined;
  }
  const usable = matches.find(({ enabled, assumable }) => enabled && assumable);
  if (!usable) {
    throw new Error(i18n.SERVICE_ACCOUNT_UNUSABLE(RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME));
  }
  return usable.id;
};

/**
 * Finds or creates the rule search service account with the privileges of the current user, as
 * AlertZero does for its workers. An existing account is reused and never changed.
 */
export const ensureRuleSearchServiceAccount = async (
  http: HttpStart,
  serviceAccounts: CoreStart['security']['serviceAccounts'] | undefined
): Promise<string> => {
  if (!serviceAccounts?.isEnabled()) {
    throw new Error(i18n.SERVICE_ACCOUNTS_DISABLED);
  }
  const existing = findUsable(await listAccounts(http));
  if (existing) {
    return existing;
  }
  try {
    const created = await serviceAccounts.create({
      name: RULE_AI_SEARCH_SERVICE_ACCOUNT_NAME,
      description: i18n.SERVICE_ACCOUNT_DESCRIPTION,
      roles: [RULE_AI_SEARCH_SERVICE_ACCOUNT_ROLE],
    });
    return created.id;
  } catch (error) {
    // Created at the same time, for example from another tab.
    if (isHttpFetchError(error) && error.response?.status === 409) {
      const concurrent = findUsable(await listAccounts(http));
      if (concurrent) {
        return concurrent;
      }
    }
    throw error;
  }
};
