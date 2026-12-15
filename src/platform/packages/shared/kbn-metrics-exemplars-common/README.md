# @kbn/metrics-exemplars-common

Single source of truth for what identifies the metrics exemplars feature, such as the id its Lens XY
overlay provider is registered under.

The feature lives in the `metricsExemplars` plugin in `x-pack`, which platform code cannot import
from. Declaring these here lets both sides refer to the same value.
