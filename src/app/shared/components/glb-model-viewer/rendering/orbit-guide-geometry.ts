const CIRCLE_SEGMENTS = 96;
const MARKER_COUNT = 8;

/**
 * Describes the orbit guide segment contract.
 */
export interface OrbitGuideSegment {
    start: [number, number, number];
    end: [number, number, number];
    revealStart: number;
    revealEnd: number;
}

/**
 * Builds an outlined, unmarked circle on the model's baseline.
 */
export function createOrbitCircleSegments(
    centerX: number,
    baselineY: number,
    centerZ: number,
    radius: number
): OrbitGuideSegment[] {
    const segments: OrbitGuideSegment[] = [];
    for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
        const startAngle = (i / CIRCLE_SEGMENTS) * Math.PI * 2;
        const endAngle = ((i + 1) / CIRCLE_SEGMENTS) * Math.PI * 2;
        segments.push({
            start: point(startAngle),
            end: point(endAngle),
            revealStart: i / CIRCLE_SEGMENTS,
            revealEnd: (i + 1) / CIRCLE_SEGMENTS
        });
    }
    return segments;

    /**
     * Returns the point on the orbit guide circle at the supplied angle and radius.
     */
    function point(angle: number): [number, number, number] {
        return [centerX + Math.cos(angle) * radius, baselineY, centerZ + Math.sin(angle) * radius];
    }
}

/**
 * Builds a ground-plane orbit circle with 45-degree azimuth ticks.
 */
export function createOrbitGuideSegments(
    centerX: number,
    baselineY: number,
    centerZ: number,
    radius: number
): OrbitGuideSegment[] {
    const segments = createOrbitCircleSegments(centerX, baselineY, centerZ, radius);

    for (let i = 0; i < MARKER_COUNT; i++) {
        const angle = (i / MARKER_COUNT) * Math.PI * 2;
        const markerLength = radius * 0.06 * (i % 2 === 0 ? 1 : 0.5);
        const markerStart = point(angle, radius - markerLength);
        const markerEnd = point(angle, radius);
        segments.push({
            start: markerStart,
            end: markerEnd,
            revealStart: i / MARKER_COUNT,
            revealEnd: i / MARKER_COUNT
        });
    }
    return segments;

    /**
     * Returns the point on the orbit guide circle at the supplied angle and radius.
     */
    function point(angle: number, distance: number): [number, number, number] {
        return [
            centerX + Math.cos(angle) * distance,
            baselineY,
            centerZ + Math.sin(angle) * distance
        ];
    }
}
