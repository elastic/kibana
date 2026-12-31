# @kbn/core-plugins-contracts-server

This package defines the plugin contracts used by the server lifecycle.

## Why this package is separate

`@kbn/core-plugins-server` depends on `@kbn/core-lifecycle-server`. Lifecycle needs these plugin contracts, so moving them into `@kbn/core-plugins-server` would make the two projects depend on each other.
