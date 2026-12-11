# @kbn/serverless-roles-cli

Regenerates the serverless project roles that `@kbn/es` mounts into local and test clusters, from
the role definitions in [elasticsearch-controller][controller]. Those copies have to match what real
projects get, otherwise tests pass locally and then fail against MKI.

```shell
node scripts/sync_serverless_roles --controller-path ~/dev/elasticsearch-controller
node scripts/sync_serverless_roles --controller-path ~/dev/elasticsearch-controller --check
```

`--controller-path` accepts the repository root or its `internal/config/roles` directory, and
defaults to `$ELASTICSEARCH_CONTROLLER_PATH`. `--check` writes nothing and exits non-zero when a
file is out of date.

Each generated file is a header, then the controller's definitions verbatim, then
`common_roles.yml`. Concatenating rather than re-serializing keeps a Kibana diff line for line
identical to the controller diff that caused it. The layout lives in `project_roles.ts` in
`@kbn/es`, next to the files it describes, and `project_roles.test.ts` there pins the result.

Adding a project type or product tier means adding an entry to `PROJECT_ROLES_MAPPINGS` and
creating the matching directory. The sync fails rather than quietly leaving a new file out.

[controller]: https://github.com/elastic/elasticsearch-controller
