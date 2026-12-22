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
  is no such identifier, so `name` is the same text as `fullName`. Use it to recognize an account
  your plugin made, never to build an `id`.
- **`fullName`** is the display name: free text of up to 100 characters. It is not unique on
  Elasticsearch. It is always present on UIAM, where it is the account's name and must be unique
  in the project. It is absent on an Elasticsearch account that was created without one. Show it
  to people, and fall back to `name` when it is missing. `getServiceAccountLabel` from
  `@kbn/security-plugin/public` does that.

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

To find an account you created earlier, keep the `id` that `create` returned. A plugin that cannot
know the `id` ahead of time, because UIAM assigns it, can list accounts and match on `name`. That
finds the account on both backends only when the plugin created it with only a `name`, or with a
`fullName` that has the same text. UIAM keeps one name, so an account created there with different
texts is listed with the `fullName` as its `name`.
