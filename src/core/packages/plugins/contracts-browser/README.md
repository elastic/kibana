# @kbn/core-plugins-contracts-browser

This package defines the plugin contracts used by the browser lifecycle.

## Why this package is separate

`@kbn/core-plugins-browser` depends on `@kbn/core-lifecycle-browser`. Lifecycle needs these plugin contracts, so moving them into `@kbn/core-plugins-browser` would make the two projects depend on each other.
