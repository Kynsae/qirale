/**
 * Maximum city scale rank value.
 */
export const MAX_CITY_SCALE_RANK = 5;

/**
 * Describes the map city contract.
 */
export interface MapCity {
    name: string;
    latitude: number;
    longitude: number;
    scaleRank: number;
}
