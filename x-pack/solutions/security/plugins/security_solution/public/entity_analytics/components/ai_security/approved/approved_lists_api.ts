/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import type { ApprovedLists } from '../../../../../common/entity_analytics/ai_security/approved/approval';
import {
  APPROVAL_RULES,
  APPROVED_DOMAINS_LIST_ID,
  APPROVED_TOOLS_LIST_ID,
  buildApprovalExceptions,
  buildApprovalRuleBody,
} from '../../../../../common/entity_analytics/ai_security/approved/rules';

const LISTS = '/api/lists';
const ITEMS = '/api/lists/items';
const PER_PAGE = 1000;

interface ListItem {
  readonly value: string;
}

/**
 * The customer's two value lists, or undefined when they aren't set up. Either list missing, the
 * lists indices missing, or either rule missing, reads as not set up, so a set-up that stopped part
 * way can be pressed again. Reading creates nothing.
 */
export const readApprovedLists = async (http: HttpSetup): Promise<ApprovedLists | undefined> => {
  const read = async (listId: string): Promise<ReadonlySet<string> | undefined> => {
    try {
      await http.get(LISTS, { version: '2023-10-31', query: { id: listId } });
      const { data } = await http.get<{ data: ListItem[] }>(`${ITEMS}/_find`, {
        version: '2023-10-31',
        query: { list_id: listId, per_page: PER_PAGE },
      });
      return new Set(data.map(({ value }) => value));
    } catch (error) {
      return undefined;
    }
  };
  const [tools, domains] = await Promise.all([
    read(APPROVED_TOOLS_LIST_ID),
    read(APPROVED_DOMAINS_LIST_ID),
  ]);
  if (!tools || !domains) {
    return undefined;
  }
  const rules = await Promise.all(
    APPROVAL_RULES.map((definition) =>
      http
        .get<{ enabled: boolean }>('/api/detection_engine/rules', {
          version: '2023-10-31',
          query: { rule_id: definition.ruleId },
        })
        .catch(() => undefined)
    )
  );
  return rules.every(Boolean)
    ? { tools, domains, alertsOn: rules.every((rule) => rule?.enabled) }
    : undefined;
};

/** Approves a value, or takes the approval away. */
export const setApproved = async (
  http: HttpSetup,
  listId: string,
  value: string,
  approved: boolean
): Promise<void> => {
  if (approved) {
    await http.post(ITEMS, {
      version: '2023-10-31',
      body: JSON.stringify({ list_id: listId, value }),
    });
  } else {
    await http.delete(ITEMS, { version: '2023-10-31', query: { list_id: listId, value } });
  }
};

/**
 * The one set-up button: makes the lists indices, the two value lists, one exception list with its
 * "is in list" item for each, and the two rules. Nothing here has run on a cluster.
 */
export const setUpApproval = async (http: HttpSetup, spaceId: string): Promise<void> => {
  await http.post(`${LISTS}/index`, { version: '2023-10-31' }).catch(() => undefined);
  for (const [id, name] of [
    [APPROVED_TOOLS_LIST_ID, 'AI security: approved tools'],
    [APPROVED_DOMAINS_LIST_ID, 'AI security: approved account domains'],
  ]) {
    await ignoreConflict(
      http.post(LISTS, {
        version: '2023-10-31',
        body: JSON.stringify({
          id,
          name,
          description: 'Kept on the AI security page',
          type: 'keyword',
        }),
      })
    );
  }
  for (const definition of APPROVAL_RULES) {
    const { list, item } = buildApprovalExceptions(definition);
    const created =
      (await ignoreConflict(
        http.post<{ id: string }>('/api/exception_lists', {
          version: '2023-10-31',
          body: JSON.stringify(list),
        })
      )) ??
      (await http.get<{ id: string }>('/api/exception_lists', {
        version: '2023-10-31',
        query: { list_id: list.list_id, namespace_type: list.namespace_type },
      }));
    await ignoreConflict(
      http.post('/api/exception_lists/items', {
        version: '2023-10-31',
        body: JSON.stringify(item),
      })
    );
    await ignoreConflict(
      http.post('/api/detection_engine/rules', {
        version: '2023-10-31',
        body: JSON.stringify(buildApprovalRuleBody(definition, spaceId, created.id)),
      })
    );
  }
};

/** Set up can be pressed again after a failure part way: what already exists (409) is left as it is. */
const ignoreConflict = async <T>(request: Promise<T>): Promise<T | undefined> => {
  try {
    return await request;
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status === 409) {
      return undefined;
    }
    throw error;
  }
};

/** Turns both rules on. Set up creates them off, so approving comes first. */
export const turnOnApprovalAlerts = async (http: HttpSetup): Promise<void> => {
  for (const definition of APPROVAL_RULES) {
    await http.patch('/api/detection_engine/rules', {
      version: '2023-10-31',
      body: JSON.stringify({ rule_id: definition.ruleId, enabled: true }),
    });
  }
};
