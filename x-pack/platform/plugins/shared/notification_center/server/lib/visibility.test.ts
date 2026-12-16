/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SecurityServiceStart } from "@kbn/core/server";
import {
  buildNotificationVisibilityFilters,
  resolveNotificationVisibility as resolveWithAccess,
} from "./visibility";

// Registry types are gated, so pin the access to keep these cases about users and roles.
const resolveNotificationVisibility = (
  req: KibanaRequest,
  security: SecurityServiceStart
) => resolveWithAccess(req, security, { visible: [], hidden: [] });

const request = { spaceId: "ops" } as unknown as KibanaRequest;

const securityFor = (
  profileUid?: string,
  roles: string[] = []
): SecurityServiceStart =>
  ({
    authc: {
      getCurrentUser: () =>
        profileUid ? { profile_uid: profileUid, roles } : null,
    },
  } as unknown as SecurityServiceStart);

describe("resolveNotificationVisibility", () => {
  it("scopes a read user to their profile and the current space", () => {
    expect(
      resolveNotificationVisibility(request, securityFor("u_reader"))
    ).toEqual({
      spaceId: "ops",
      profileUid: "u_reader",
      includeSystem: false,
    });
  });

  it("does not treat an All-privilege role as a superuser", () => {
    expect(
      resolveNotificationVisibility(
        request,
        securityFor("u_admin", ["kibana_admin"])
      ).includeSystem
    ).toBe(false);
  });

  it.each(["superuser", "system_indices_superuser", "admin"])(
    "lets %s include system notifications",
    (role) => {
      expect(
        resolveNotificationVisibility(request, securityFor("u_root", [role]))
      ).toEqual({
        spaceId: "ops",
        profileUid: "u_root",
        includeSystem: true,
      });
    }
  );

  it("omits profileUid when the caller has no user profile", () => {
    expect(resolveNotificationVisibility(request, securityFor())).toEqual({
      spaceId: "ops",
      includeSystem: false,
    });
  });
});

describe("privilege-gated types", () => {
  const base = { spaceId: "ops", profileUid: "u1", includeSystem: false };
  const ref = { namespace: "ns", type: "t" };
  const typeClause = {
    bool: { filter: [{ term: { namespace: "ns" } }, { term: { type: "t" } }] },
  };

  it("adds no clauses without gated types", () => {
    expect(buildNotificationVisibilityFilters(base)).toHaveLength(2);
  });

  it("shows no-user notifications of a held type to a non-superuser", () => {
    const [, audience] = buildNotificationVisibilityFilters({
      ...base,
      visibleGatedTypes: [ref],
    });
    expect(JSON.stringify(audience)).toContain(
      JSON.stringify({
        bool: {
          filter: [typeClause],
          must_not: { exists: { field: "profile_uid" } },
        },
      })
    );
  });

  it("excludes a type the caller lacks, even when addressed to them", () => {
    const filters = buildNotificationVisibilityFilters({
      ...base,
      hiddenGatedTypes: [ref],
    });
    expect(filters[2]).toEqual({ bool: { must_not: [typeClause] } });
  });

  it("derives gated types from request.authzResult", () => {
    const authzRequest = {
      spaceId: "ops",
      authzResult: { a: true },
    } as unknown as KibanaRequest;
    const visibility = resolveWithAccess(
      authzRequest,
      securityFor("u1"),
      {
        visible: [ref],
        hidden: [{ namespace: "ns", type: "other" }],
      }
    );
    expect(visibility.visibleGatedTypes).toEqual([ref]);
    expect(visibility.hiddenGatedTypes).toEqual([{ namespace: "ns", type: "other" }]);
  });
});
