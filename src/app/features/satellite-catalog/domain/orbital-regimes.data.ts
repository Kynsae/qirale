/** CONSTANTS */
/** Canonical list of orbital regime codes used by the application. */
export const ORBITAL_REGIMES = {
    GEO: "GEO",
    IGO: "IGO",
    EGO: "EGO",
    NSO: "NSO",
    GTO: "GTO",
    MEO: "MEO",
    GHO: "GHO",
    LEO: "LEO",
    HAO: "HAO",
    MGO: "MGO",
    HEO: "HEO",
    LMO: "LMO",
    UFO: "UFO",
    ESO: "ESO"
} as const satisfies Record<string, string>;

export type OrbitalRegime = (typeof ORBITAL_REGIMES)[keyof typeof ORBITAL_REGIMES];
