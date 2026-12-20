import type { GPSCoordinates } from "../../../core/models/geo/gps-coordinates.model";
import type { DynamicProperty } from "./colorize";

export type ColorizeMetricsRequest =
    | { type: "initialize"; catalogRevision: number; orbitalElements: Float64Array }
    | {
          type: "calculate";
          requestId: number;
          catalogRevision: number;
          property: DynamicProperty;
          timestamp: number;
          location: GPSCoordinates | null;
      };

export type ColorizeMetricsResponse =
    | { type: "values"; requestId: number; catalogRevision: number; values: Float64Array }
    | { type: "error"; requestId: number; catalogRevision: number; message: string };
