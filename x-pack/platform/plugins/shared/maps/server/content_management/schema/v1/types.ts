import type { z } from '@kbn/zod';
import type { mapsSearchOptionsSchema } from './cm_services';

export type MapsSearchOptions = z.output<typeof mapsSearchOptionsSchema>;
