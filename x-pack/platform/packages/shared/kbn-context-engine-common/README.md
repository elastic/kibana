# @kbn/context-engine-common

The request and response types Context Engine shares with other plugins and packages, and the constants those consumers need with them.

Agent Builder's tools return Context Engine's results, but `@kbn/agent-builder-server` cannot import from the Context Engine
plugin: the plugin already depends on that package, so the import would be a cycle. Both sides import from this package instead.

It holds types and constants only and depends on no plugin. Code that needs a running plugin belongs in `@kbn/context-engine-plugin`.
