# Core

Core provides the browser and server services Kibana plugins build on. Start with the
contract for what a plugin receives, or the composition code for what actually runs.

| Environment | Plugin setup | Plugin start | Construction and startup | Plugin exports |
| --- | --- | --- | --- | --- |
| Browser | [CoreSetup](packages/lifecycle/browser/src/core_setup.ts) | [CoreStart](packages/lifecycle/browser/src/core_start.ts) | [CoreSystem](packages/root/browser/src/core_system.ts) | [@kbn/core/public](packages/core/public/index.ts) |
| Server | [CoreSetup](packages/lifecycle/server/src/core_setup.ts) | [CoreStart](packages/lifecycle/server/src/core_start.ts) | [Server](packages/root/server/src/server.ts) | [@kbn/core/server](packages/core/server/index.ts) |

## Find a service

Browse [packages](packages) by domain, then environment. A contract member usually
maps to the corresponding kebab-case folder: `core.uiSettings` to [ui-settings](packages/ui-settings),
`core.savedObjects` to [saved-objects](packages/saved-objects). Choose `browser` or
`server`; `common` holds code shared by both. Start at the service in `src/`.
Its setup and start return values show which capabilities it supplies. Follow a
capability into its own folder for details, tests and mocks.

- **One package:** [Overlays](packages/overlays/browser) keeps the public API
  (`index.ts`), Core implementation (`internal.ts`) and tests' factories
  (`mocks.ts`) behind different entry points in the same package.
- **Separate contracts:** [HTTP server](packages/http/server) can be consumed without
  depending on [the implementation](packages/http/server-internal). Look under
  `<environment>-internal/src/` when the implementation has its own project.

Not every directory is a plugin API. [application](packages/application) is the
application service; [apps](packages/apps) implements Core's own apps.
[base](packages/base), [di](packages/di), [environment](packages/environment) and
[preboot](packages/preboot) support startup. [mount-utils](packages/mount-utils)
and [test-helpers](packages/test-helpers) provide utilities. Use the lifecycle
contracts above rather than assuming every service is available to plugins.

## Further reading

- [Plugin conventions](CONVENTIONS.md) and [testing](TESTING.md)
- [Saved Objects migration algorithm](packages/saved-objects/migration-server/src/README.md)
- [Server logging](packages/logging/server)
