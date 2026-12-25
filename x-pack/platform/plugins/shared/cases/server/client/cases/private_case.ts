/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CasePatchRequest } from '../../../common/types/api';
import type { CaseUserProfile } from '../../../common/types/domain/user/v1';
import { MAX_ASSIGNEES_PER_CASE } from '../../../common/constants';
import type { ConfigType } from '../../config';
import type { CaseSavedObjectTransformed } from '../../common/types/case';
import type { LicensingService } from '../../services/licensing';

interface ActingUser {
  profile_uid?: string;
}

/**
 * Whether a stored case is private. A case without the attribute is not private.
 */
export const isPrivateCase = (attributes: { private?: boolean }): boolean =>
  attributes.private === true;

/**
 * Rejects any request that carries `private` while the technical preview flag is off.
 */
export const assertPrivateCasesEnabled = (config: ConfigType): void => {
  if (!config.privateCases.enabled) {
    throw Boom.badRequest(
      'Private cases are not enabled. The "private" field cannot be set while xpack.cases.privateCases.enabled is false.'
    );
  }
};

/**
 * The tier gate for making a case private. Today this is the Enterprise license check.
 *
 * SEAM: the Serverless tier gate (for example the Complete feature tier) has not been researched.
 * It belongs here, next to the license check, so create and update share it. It must not be
 * guessed: until it is defined, Serverless follows the license the project reports.
 */
export const assertCanMakeCasesPrivate = async (
  licensingService: LicensingService
): Promise<void> => {
  const isEnterprise = await licensingService.isAtLeastEnterprise();

  if (!isEnterprise) {
    throw Boom.forbidden(
      'In order to make cases private, you must be subscribed to an Elastic Enterprise license'
    );
  }
};

/**
 * Assignees a private case ends up with. The acting user is added when missing. A case that would
 * still have no assignee, or more than the limit, is rejected.
 */
const getAssigneesForPrivateCase = ({
  assignees,
  user,
  caseId,
}: {
  assignees: CaseUserProfile[];
  user: ActingUser;
  caseId?: string;
}): CaseUserProfile[] => {
  const target = caseId ? `case ${caseId}` : 'a new case';
  const actingUid = user.profile_uid;
  const withActingUser =
    actingUid != null && !assignees.some(({ uid }) => uid === actingUid)
      ? [...assignees, { uid: actingUid }]
      : assignees;

  if (withActingUser.length === 0) {
    throw Boom.badRequest(
      `A private case must have at least one assignee. Assign a user to make ${target} private.`
    );
  }

  if (withActingUser.length > MAX_ASSIGNEES_PER_CASE) {
    throw Boom.badRequest(
      `Cannot make ${target} private: adding you as an assignee would exceed the limit of ${MAX_ASSIGNEES_PER_CASE} assignees.`
    );
  }

  return withActingUser;
};

/**
 * Applies the private case rules to a create request and returns the assignees to store.
 * The creator is the first assignee of a private case when nobody else is assigned.
 */
export const resolvePrivateCreateAssignees = async ({
  isPrivate,
  assignees,
  user,
  config,
  licensingService,
}: {
  isPrivate: boolean | undefined;
  assignees: CaseUserProfile[] | undefined;
  user: ActingUser;
  config: ConfigType;
  licensingService: LicensingService;
}): Promise<CaseUserProfile[] | undefined> => {
  if (isPrivate === undefined) {
    return assignees;
  }

  assertPrivateCasesEnabled(config);

  if (isPrivate === false) {
    return assignees;
  }

  await assertCanMakeCasesPrivate(licensingService);

  return getAssigneesForPrivateCase({ assignees: assignees ?? [], user });
};

/**
 * Applies the private case rules to a single update request. Making a case private adds the acting
 * user to the assignees; removing the last assignee of a private case is rejected.
 */
const applyRulesToUpdate = ({
  request,
  originalCase,
  user,
}: {
  request: CasePatchRequest;
  originalCase: CaseSavedObjectTransformed;
  user: ActingUser;
}): CasePatchRequest => {
  const wasPrivate = isPrivateCase(originalCase.attributes);
  const willBePrivate = request.private ?? wasPrivate;

  if (!willBePrivate) {
    return request;
  }

  const assignees = request.assignees ?? originalCase.attributes.assignees ?? [];

  if (request.private === true && !wasPrivate) {
    // Unlike create, nobody is the "first assignee" here: a case that has no assignees and gets
    // none in this request is rejected before the acting user is added.
    if (assignees.length === 0) {
      throw Boom.badRequest(
        `A private case must have at least one assignee. Assign a user to make case ${request.id} private.`
      );
    }

    return {
      ...request,
      assignees: getAssigneesForPrivateCase({
        assignees: assignees.map(({ uid }) => ({ uid })),
        user,
        caseId: request.id,
      }),
    };
  }

  if (request.assignees !== undefined && request.assignees.length === 0) {
    throw Boom.badRequest(
      `Cannot remove the last assignee of the private case ${request.id}. A private case must have at least one assignee.`
    );
  }

  return request;
};

/**
 * Applies the private case rules to the cases of an update request and returns the requests to
 * process. The assignee rule applies to stored private cases whether or not the flag is on;
 * setting `private` needs the flag and, to make a case private, the license.
 */
export const applyPrivateCaseRulesToUpdates = async ({
  requests,
  casesMap,
  user,
  config,
  licensingService,
}: {
  requests: CasePatchRequest[];
  casesMap: Map<string, CaseSavedObjectTransformed>;
  user: ActingUser;
  config: ConfigType;
  licensingService: LicensingService;
}): Promise<CasePatchRequest[]> => {
  if (requests.some(({ private: requested }) => requested !== undefined)) {
    assertPrivateCasesEnabled(config);
  }

  const makesACasePrivate = requests.some(
    ({ id, private: requested }) =>
      requested === true && !isPrivateCase(casesMap.get(id)?.attributes ?? {})
  );

  if (makesACasePrivate) {
    await assertCanMakeCasesPrivate(licensingService);
  }

  return requests.map((request) => {
    const originalCase = casesMap.get(request.id);

    // Unknown ids, and ids that resolved to a saved object error, are reported by the caller.
    return originalCase?.attributes == null
      ? request
      : applyRulesToUpdate({ request, originalCase, user });
  });
};
