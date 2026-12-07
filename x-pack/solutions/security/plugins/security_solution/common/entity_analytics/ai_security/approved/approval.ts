/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AI_POLICIES } from '../policies/policy_definitions';
import { getEmailDomain } from '../sessions/session_summary';

/** The two lists the customer keeps. A list that doesn't exist is not set up. */
export interface ApprovedLists {
  /** Approved tool names, as `gen_ai.agent.name`: `claude_code`, `cursor`. */
  readonly tools: ReadonlySet<string>;
  /** Approved account domains, lower-case: `example.org`. */
  readonly domains: ReadonlySet<string>;
  /** Whether the two rules are on. They are created off. */
  readonly alertsOn?: boolean;
}

export interface Approval {
  /** The tool is not on the approved list. */
  readonly notApproved: boolean;
  /** The account's domain is not on the approved list. Never set for a session with no account email. */
  readonly personalAccount: boolean;
}

export const hasApprovalFlag = ({ notApproved, personalAccount }: Approval): boolean =>
  notApproved || personalAccount;

const NO_FLAGS: Approval = { notApproved: false, personalAccount: false };

/**
 * What the two lists say about a tool and an account, worked out from the summary's fields and the
 * lists' items alone, so it needs no store. With no lists set up it says nothing. A session with no
 * account email is "Account not reported by the vendor" and is never called personal.
 */
export const getApproval = (
  { tool, email }: { readonly tool?: string; readonly email?: string },
  lists: ApprovedLists | undefined,
  sources?: readonly string[]
): Approval => {
  if (!lists) return NO_FLAGS;
  const domain = getEmailDomain(email);
  return {
    notApproved: !!tool && !lists.tools.has(tool) && isJudged('tool', sources),
    personalAccount: !!domain && !lists.domains.has(domain) && isJudged('domain', sources),
  };
};

/**
 * Whether a policy that judges this kind of value reads one of the sources. A flag the approved lists would give is only
 * said where a policy stands behind it: a source no policy reads, such as ChatGPT Enterprise, is not called "Not approved"
 * with nothing beside it in the Alert or policy column. With no sources given, nothing is left out.
 */
const isJudged = (kind: 'tool' | 'domain', sources: readonly string[] | undefined): boolean =>
  !sources ||
  AI_POLICIES.some(
    (policy) =>
      policy.valueKind === kind && policy.sources.some((source) => sources.includes(source))
  );
