# Kibana Security Plugin

See [Configuring security in
Kibana](https://www.elastic.co/guide/en/kibana/current/using-kibana-with-security.html).

## Audit logging

This section has been migrated to the dev docs system: `dev_docs/key_concepts/audit_logging.mdx`

## Service accounts

A service account is an identity that a workload runs as, in place of the user who last edited it.
Plugins create accounts and bind them to workloads through `core.security.serviceAccounts`.

Every account has an `id`, a `name`, and sometimes a `fullName`. They mean different things, so
read this before you store or compare one.

- **`id`** identifies the account. Store it, look the account up by it, and pass it to bindings and
  to `run_as`. On Elasticsearch it is `kibana/<name>`. On UIAM (Serverless) UIAM assigns it. Do not
  parse it and do not rebuild it from `name`.
- **`name`** is a short identifier. On Elasticsearch it is the part of the `id` after `kibana/`,
  and it is unique: letters, digits, hyphens and underscores, up to 128 characters. On UIAM there
  is no such identifier, so `name` is the same text as `fullName`. UIAM keeps it unique within a
  project today, but there is no guarantee that it stays unique. Never use it to build an `id`.
- **`fullName`** is the display name: free text of up to 100 characters. It is not unique on
  Elasticsearch, so two accounts can share one. On UIAM it is the account's name, which UIAM keeps
  unique within a project today, with no guarantee that it stays so. It is always present on UIAM.
  It is absent on an Elasticsearch account that was created without one. Show it
  to people, and fall back to `name` when it is missing. `getServiceAccountLabel` from
  `@kbn/security-plugin/public` does that. When people need to tell two accounts apart, show the
  `id` as well.

To create an account, pass `name`, `fullName` or both. Pass both to work on either backend with a
readable name:

```ts
const { id } = await core.security.serviceAccounts.create(request, {
  name: 'my-plugin-worker', // required on Elasticsearch, becomes `kibana/my-plugin-worker`
  fullName: 'My plugin worker', // shown to people
  roles: ['viewer'],
});
```

An Elasticsearch create needs a `name`. A UIAM create needs a `name` or a `fullName`, and uses the
`fullName` when both are given. A call that passes only `name` still works on both backends.

A create answers 409 when the name is taken. On Elasticsearch that is the `name`, because it makes
the `id`. On UIAM it is the account's name, which UIAM refuses to repeat within a project today.

To find an account you created earlier, keep the `id` that `create` returned. It is the only safe
key. UIAM names are unique today, but there is no guarantee that they stay unique, so a plugin
that matches on one must not build on it: matching on a name can return more than one account,
and creating when nothing matches can leave a second account with the same name. A plugin that has
to look an account up before it has an `id` must handle several matches, and should store the `id`
as soon as it has one.
