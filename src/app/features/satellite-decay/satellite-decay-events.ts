import { computed, type Signal } from "@angular/core";
import type { Satellite } from "../../core/models/satellite/satellite.model";

export interface CalculatedDecayEvent {
    fingerprint: string;
    crossingTime: number;
}

const EMPTY_INDICES: ReadonlySet<number> = new Set();

/** Tracks only catalog entries with a matching prediction as the simulation clock changes. */
export function createDecayedCatalogIndices(
    catalog: Signal<readonly Satellite[]>,
    decayEvents: Signal<ReadonlyMap<string, CalculatedDecayEvent>>,
    currentTime: Signal<number>
): Signal<ReadonlySet<number>> {
    const matchingEvents = computed(() => {
        const events = decayEvents();
        if (events.size === 0) return [];

        const matches: { catalogIndex: number; crossingTime: number }[] = [];
        catalog().forEach((satellite, catalogIndex) => {
            const event = events.get(satellite.id);
            if (event && event.fingerprint === orbitalFingerprint(satellite)) {
                matches.push({ catalogIndex, crossingTime: event.crossingTime });
            }
        });
        return matches;
    });

    return computed(
        () => {
            const events = matchingEvents();
            if (events.length === 0) return EMPTY_INDICES;

            const time = currentTime();
            const hiddenIndices = new Set<number>();
            for (const event of events) {
                if (time >= event.crossingTime) hiddenIndices.add(event.catalogIndex);
            }
            return hiddenIndices;
        },
        {
            equal: (left, right) => {
                if (left.size !== right.size) return false;
                for (const index of left) if (!right.has(index)) return false;
                return true;
            }
        }
    );
}

export function orbitalFingerprint(satellite: Satellite): string {
    return [
        satellite.epoch,
        satellite.meanMotion,
        satellite.eccentricity,
        satellite.inclination,
        satellite.raOfAscNode,
        satellite.argOfPericenter,
        satellite.meanAnomaly,
        satellite.bstar,
        satellite.noradId
    ].join(":");
}
