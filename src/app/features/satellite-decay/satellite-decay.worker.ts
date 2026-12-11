import { buildSatelliteRecords } from "../map-view/engine/orbit/satellite-records";
import type {
    SatelliteDecayWorkerRequest,
    SatelliteDecayWorkerResponse
} from "./satellite-decay.model";
import { predictSatelliteDecay } from "./satellite-decay-prediction";

interface SatelliteDecayWorkerScope {
    onmessage: ((event: MessageEvent<SatelliteDecayWorkerRequest>) => void) | null;
    postMessage(message: SatelliteDecayWorkerResponse): void;
}

const workerScope = self as unknown as SatelliteDecayWorkerScope;

workerScope.onmessage = ({ data }): void => {
    let prediction = null;
    try {
        const record = buildSatelliteRecords(data.orbitalElements)[0];
        prediction = record
            ? predictSatelliteDecay(record, data.satelliteId, data.calculationHorizonMs)
            : null;
    } catch (error) {
        console.error("Could not calculate satellite decay prediction.", error);
    }

    workerScope.postMessage({
        type: "prediction",
        requestId: data.requestId,
        prediction
    });
};
