import { propagate, type SatRec } from "satellite.js";
import {
    calculateSatelliteMetrics,
    createSatelliteMetricsContext,
    type SatelliteMetrics
} from "../../../core/utils/satellite-metrics";
import { buildSatelliteRecords } from "../engine/orbit/satellite-records";
import type { DynamicProperty } from "./colorize";
import type { ColorizeMetricsRequest, ColorizeMetricsResponse } from "./colorize-metrics.model";

const METRIC_KEYS: Record<DynamicProperty, keyof SatelliteMetrics> = {
    speed: "speedKmh",
    altitude: "altitudeKm",
    brightness: "brightnessPercent",
    elevation: "elevationDegrees",
    azimuth: "azimuthDegrees",
    latitude: "latitude",
    longitude: "longitude"
};

const worker = self as unknown as {
    onmessage: ((event: MessageEvent<ColorizeMetricsRequest>) => void) | null;
    postMessage(message: ColorizeMetricsResponse, transfer?: Transferable[]): void;
};
let catalogRevision = -1;
let records: (SatRec | null)[] = [];

worker.onmessage = ({ data }): void => {
    if (data.type === "initialize") {
        catalogRevision = data.catalogRevision;
        records = buildSatelliteRecords(data.orbitalElements);
        return;
    }
    try {
        if (data.catalogRevision !== catalogRevision)
            throw new Error("Satellite catalog is unavailable.");
        const date = new Date(data.timestamp);
        const context = createSatelliteMetricsContext(date, data.location);
        const values = new Float64Array(records.length);
        values.fill(Number.NaN);
        const metric = METRIC_KEYS[data.property];
        for (let index = 0; index < records.length; index += 1) {
            const record = records[index];
            if (!record) continue;
            try {
                const propagated = propagate(record, date, { communityDecayCheckEnabled: true });
                if (!propagated?.position || !propagated.velocity) continue;
                const value = calculateSatelliteMetrics(
                    propagated,
                    context,
                    data.property === "brightness"
                )?.[metric];
                if (value !== null && value !== undefined && Number.isFinite(value))
                    values[index] = value;
            } catch {
                // A bad orbit should not prevent other satellites from being colored.
            }
        }
        worker.postMessage({ type: "values", requestId: data.requestId, catalogRevision, values }, [
            values.buffer
        ]);
    } catch (error: unknown) {
        worker.postMessage({
            type: "error",
            requestId: data.requestId,
            catalogRevision: data.catalogRevision,
            message:
                error instanceof Error ? error.message : "Could not calculate satellite values."
        });
    }
};
