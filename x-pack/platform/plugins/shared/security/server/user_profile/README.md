# User profile service

This folder contains the user profile service. This document explains how the service finds the profile of the user that a request acts for.

## Methods

| Method                  | Contract | Returns                                                       | Use it to                                                     |
| ----------------------- | -------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| `getCurrent`            | Public   | The profile of the current user                               | Read the profile, for example to show the name or the avatar. |
| `getCurrentProfileId`   | Public   | The profile ID of the current user                            | Record who did something, when you need only the ID.          |
| `getCredentialIdentity` | Internal | The user and profile ID of the credentials in the header      | Find who owns the credentials, not who the current user is.   |

The "current user" comes from the session, from a user that Task Manager binds to a fake request, or from the `Authorization` header. `getCredentialIdentity` reads only the `Authorization` header. Object-level security (OLS) and the HTTP authentication provider use it.

## How `getCurrentProfileId` finds the profile ID

The service does the checks from top to bottom. The first check that gives an answer stops the search. Only the last step reads the `Authorization` header.

```mermaid
flowchart TD
  start(["getCurrentProfileId(request)"])
  start --> pre{"Security enabled and request authenticated?"}
  pre -->|"no"| stop["null, or an error for an unauthenticated request"]
  pre -->|"yes"| fake{"Fake request bound to a user with a profile?"}
  fake -->|"yes"| fromFake["Profile ID of the bound user"]
  fake -->|"no"| sess{"Session cookie?"}
  sess -->|"yes"| fromSession["Profile ID stored in the Kibana session"]
  sess -->|"no"| runas{"Run-as header?"}
  runas -->|"yes"| noRunAs["null: the header belongs to the proxy"]
  runas -->|"no"| hdr{"Supported Authorization header?"}
  hdr -->|"no"| none["null"]
  hdr -->|"yes"| cache

  subgraph resolver ["Credential identity resolver, the same as getCredentialIdentity"]
    cache{"Identity cached for these credentials?"}
    cache -->|"no"| scheme{"Credential type"}
    scheme -->|"UIAM API key"| uiamKey["UIAM: key creator, profile ID derived from the user ID"]
    scheme -->|"Stack API key"| esKey["Elasticsearch: profile ID of the key owner"]
    scheme -->|"Basic"| basic["Elasticsearch: activate the profile of the user"]
    scheme -->|"UIAM access token"| token["Kibana: the user it already authenticated, not cached"]
    uiamKey --> store["Cache the identity"]
    esKey -->|"only with a profile"| store
    basic --> store
    cache -->|"yes"| identity
    store --> identity
    token --> identity
    identity["Identity: profile ID and username"]
  end

  identity --> out{"Has a profile ID?"}
  out -->|"yes"| fromCreds["Profile ID of the user the credentials act for"]
  out -->|"no"| noProfile["null: credentials act for no user, or no profile yet"]

  classDef found fill:#d3f9d8,stroke:#2b8a3e,color:#1b4332
  classDef empty fill:#f1f3f5,stroke:#868e96,color:#343a40
  classDef es fill:#fff3bf,stroke:#e67700,color:#5c3d00
  classDef uiam fill:#e5dbff,stroke:#6741d9,color:#2b1a6b
  classDef kbn fill:#d0ebff,stroke:#1864ab,color:#0b3866

  class fromFake,fromSession,fromCreds found
  class stop,noRunAs,none,noProfile empty
  class esKey,basic es
  class uiamKey uiam
  class token,store kbn
```

The colors show the source of an answer: green is a profile ID, gray is `null`, yellow is Elasticsearch, purple is UIAM, and blue is Kibana.

Some steps need more detail:

- **Fake request.** Kibana creates a fake request for background work, for example a Task Manager task. Task Manager binds the user who scheduled the task to the request. That user is who started the work, which is not always the owner of the credentials.
- **Session.** The session stores the profile ID. When the request has a session cookie, the service does not read the `Authorization` header.
- **Run-as header.** A proxy that sends `es-security-runas-user` puts its own credentials in the `Authorization` header. A profile from these credentials is the profile of the proxy, not of the user. As a result, the service returns `null`.
- **UIAM users.** The profile ID of a UIAM user is derived from the user ID. Elasticsearch creates the profile when the user logs in for the first time. As a result, `getCurrent` can return `null` for a profile ID that `getCurrentProfileId` returns.

`getCurrent` does the same checks. For Basic credentials, it activates the profile on every call. Only an activation copies the current roles and details of the user into the profile. Elasticsearch checks the privileges of a profile against these roles.

## Credential identity resolver

The `CredentialIdentityResolver` class is in [`../authentication/credential_identity_resolver.ts`](../authentication/credential_identity_resolver.ts). It finds the user that the credentials act for, and it caches the answer:

| Credentials       | Source of the answer                                                            | Cached                            |
| ----------------- | ------------------------------------------------------------------------------- | --------------------------------- |
| UIAM API key      | UIAM gives the creator of the key. The profile ID is derived from the creator.  | Always                            |
| UIAM access token | Kibana already authenticated the user. The profile ID is derived from the user. | Never, because there is no lookup |
| Stack API key     | Elasticsearch gives the owner of the key and the profile ID of the owner.       | Only when the owner has a profile |
| Basic             | Elasticsearch activates the profile of the user.                                | Always                            |

The class comment describes the cache rules: the time limit, the size limit, and how the cache keys protect the credentials. It also explains why the resolver does not check a cached identity again.

A cached identity can outlive a revoked key or a changed password. Do not use a profile ID as proof that the credentials are valid.

## Why OLS uses `getCredentialIdentity`

OLS needs the user that a request acts as, and two steps of `getCurrentProfileId` give a different user:

- For a fake request, `getCurrentProfileId` gives the user who scheduled the task. OLS needs the owner of the credentials that the task runs with.
- For a request with a session cookie and an `Authorization` header, the header authenticates the request. `getCurrentProfileId` gives the user of the session.

OLS reads the profile ID of a session from the authenticated principal. For all other requests, it calls `getCredentialIdentity`.

## Tests

- Unit tests: [`user_profile_service.test.ts`](./user_profile_service.test.ts) and [`credential_identity_resolver.test.ts`](../authentication/credential_identity_resolver.test.ts).
- Scout API tests for Basic credentials and Stack API keys (stateful): [`es_profile_ids.spec.ts`](../../test/scout_session_credentials/api/tests/es_profile_ids.spec.ts).
- Scout API tests for UIAM API keys (serverless): [`uiam_api_key_profile.spec.ts`](../../test/scout_uiam_local/api/parallel_tests/uiam_api_key_profile.spec.ts).
- Scout API tests for UIAM access tokens (serverless): [`uiam_bearer_profile.spec.ts`](../../test/scout_uiam_oauth_local/api/parallel_tests/uiam_bearer_profile.spec.ts).
