/**
 * Catalog indexes are packed in ascending order by the propagation worker.
 */
export function findSatellitePositionIndex(
    catalogIndices: Uint32Array,
    catalogIndex: number
): number {
    let low = 0;
    let high = catalogIndices.length - 1;
    while (low <= high) {
        const middle = low + Math.floor((high - low) / 2);
        const candidate = catalogIndices[middle];
        if (candidate === catalogIndex) return middle;
        if (candidate < catalogIndex) low = middle + 1;
        else high = middle - 1;
    }
    return -1;
}
