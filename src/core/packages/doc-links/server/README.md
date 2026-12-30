# @kbn/core-doc-links-server

Plugins use `coreStart.docLinks` to access documentation links for the running Kibana version.

## Entry points

- `@kbn/core-doc-links-server`: The [preboot, setup and start types](src/types.ts).
- `@kbn/core-doc-links-server/internal`: The [DocLinksService](src/doc_links_service.ts) implementation.
- `@kbn/core-doc-links-server/mocks`: `docLinksServiceMock` for tests.
