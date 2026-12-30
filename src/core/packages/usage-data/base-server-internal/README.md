# @kbn/core-usage-data-base-server-internal

This package holds the Usage Data types and constants shared across Core services.

## Why this package is separate

Saved Objects routes use `InternalCoreUsageDataSetup` from this package. The Usage Data implementation already depends on `@kbn/core-saved-objects-server-internal`. Moving these shared types into `@kbn/core-usage-data-server-internal` would make the two implementations depend on each other.
