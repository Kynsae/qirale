/**
 * CONSTANTS
 */
/**
 * Canonical list of orbital regime codes used by the application.
 */
export const ORBITAL_REGIMES = {
    LEO: "LEO",
    LMO: "LMO",
    MEO: "MEO",
    NSO: "NSO",
    MGO: "MGO",
    GTO: "GTO",
    GEO: "GEO",
    EGO: "EGO",
    IGO: "IGO",
    HEO: "HEO",
    GHO: "GHO",
    HAO: "HAO",
    UFO: "UFO",
    ESO: "ESO"
} as const satisfies Record<string, string>;

/**
 * Defines the orbital regime type.
 */
export type OrbitalRegime = (typeof ORBITAL_REGIMES)[keyof typeof ORBITAL_REGIMES];
