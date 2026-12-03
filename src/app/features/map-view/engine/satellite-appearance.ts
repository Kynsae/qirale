/**
 * Provides the value value.
 */
export const SATELLITE_APPEARANCE = Object.freeze({
    pointSizeCssPixels: Object.freeze({ selected: 10, emphasized: 2.5, deemphasized: 1.5 }),
    opacity: Object.freeze({ selected: 1.0, emphasized: 0.6, deemphasized: 0.15 }),
    grayLevel: Object.freeze({ selected: 1, emphasized: 1, deemphasized: 1 }),
    hoverRing: Object.freeze({ gapCssPixels: 4, widthCssPixels: 2 })
});

/**
 * Describes the satellite particle appearance contract.
 */
export interface SatelliteParticleAppearance {
    readonly pointSizeCssPixels: number;
    readonly opacity: number;
    readonly grayLevel: number;
}

const SELECTED_APPEARANCE: SatelliteParticleAppearance = Object.freeze({
    pointSizeCssPixels: SATELLITE_APPEARANCE.pointSizeCssPixels.selected,
    opacity: SATELLITE_APPEARANCE.opacity.selected,
    grayLevel: SATELLITE_APPEARANCE.grayLevel.selected
});
const EMPHASIZED_APPEARANCE: SatelliteParticleAppearance = Object.freeze({
    pointSizeCssPixels: SATELLITE_APPEARANCE.pointSizeCssPixels.emphasized,
    opacity: SATELLITE_APPEARANCE.opacity.emphasized,
    grayLevel: SATELLITE_APPEARANCE.grayLevel.emphasized
});
const DEEMPHASIZED_APPEARANCE: SatelliteParticleAppearance = Object.freeze({
    pointSizeCssPixels: SATELLITE_APPEARANCE.pointSizeCssPixels.deemphasized,
    opacity: SATELLITE_APPEARANCE.opacity.deemphasized,
    grayLevel: SATELLITE_APPEARANCE.grayLevel.deemphasized
});

/**
 * Shared point appearance values for the map and observer-centered plot.
 */
export function getSatelliteParticleAppearance(
    selected: boolean,
    emphasized: boolean
): SatelliteParticleAppearance {
    if (selected) return SELECTED_APPEARANCE;
    return emphasized ? EMPHASIZED_APPEARANCE : DEEMPHASIZED_APPEARANCE;
}
