import type { LineArtMesh } from "./types.js";

/**
 * Provides the value value.
 */
export const EDGE_INSTANCE_FLOATS = 14;

/**
 * Describes the edge geometry contract.
 */
export interface EdgeGeometry {
    /**
     * start(3), end(3), normalA(3), normalB(3), creaseAngle(1), boundary(1).
     */
    instances: Float32Array;
    edgeCount: number;
}

/**
 * Describes the edge adjacency contract.
 */
interface EdgeAdjacency {
    startIndex: number;
    endIndex: number;
    normalA: [number, number, number];
    normalB: [number, number, number];
    faceCount: number;
}

/**
 * Build one immutable GPU-ready instance per unique geometric edge.
 */
export function buildEdgeGeometry(mesh: LineArtMesh): EdgeGeometry {
    validateMesh(mesh);

    const vertexCount = mesh.positions.length / 3;
    const canonicalVertexIds = new Uint32Array(vertexCount);
    const vertexIdByPosition = new Map<string, number>();
    let nextVertexId = 0;
    for (let i = 0; i < vertexCount; i++) {
        const offset = i * 3;
        const x = mesh.positions[offset]!;
        const y = mesh.positions[offset + 1]!;
        const z = mesh.positions[offset + 2]!;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
            throw new RangeError("Mesh positions must be finite.");
        }
        const key = `${x},${y},${z}`;
        let id = vertexIdByPosition.get(key);
        if (id === undefined) {
            id = nextVertexId++;
            vertexIdByPosition.set(key, id);
        }
        canonicalVertexIds[i] = id;
    }

    const edges = new Map<string, EdgeAdjacency>();
    for (let i = 0; i < mesh.indices.length; i += 3) {
        const indexA = mesh.indices[i]!;
        const indexB = mesh.indices[i + 1]!;
        const indexC = mesh.indices[i + 2]!;
        if (indexA >= vertexCount || indexB >= vertexCount || indexC >= vertexCount) {
            throw new RangeError(
                `Triangle ${i / 3} contains an index outside the positions array.`
            );
        }

        const normal = calculateFaceNormal(mesh.positions, indexA, indexB, indexC, i / 3);

        addEdge(indexA, indexB, normal);
        addEdge(indexB, indexC, normal);
        addEdge(indexC, indexA, normal);
    }

    const instances = new Float32Array(edges.size * EDGE_INSTANCE_FLOATS);
    let offset = 0;
    for (const edge of edges.values()) {
        const isBoundary = edge.faceCount !== 2;
        writePoint(mesh.positions, edge.startIndex, instances, offset);
        writePoint(mesh.positions, edge.endIndex, instances, offset + 3);
        instances.set(edge.normalA, offset + 6);
        instances.set(edge.normalB, offset + 9);
        instances[offset + 12] = isBoundary
            ? 0
            : measureCreaseAngleDegrees(edge.normalA, edge.normalB);
        instances[offset + 13] = isBoundary ? 1 : 0;
        offset += EDGE_INSTANCE_FLOATS;
    }
    if (edges.size === 0) throw new RangeError("The mesh contains no non-degenerate edges.");

    return {
        instances,
        edgeCount: edges.size
    };

    /**
     * Adds edge.
     * @param startIndex - Index of the item to process.
     * @param endIndex - Index of the item to process.
     */
    function addEdge(
        startIndex: number,
        endIndex: number,
        faceNormal: [number, number, number]
    ): void {
        const canonicalStart = canonicalVertexIds[startIndex]!;
        const canonicalEnd = canonicalVertexIds[endIndex]!;

        const first = Math.min(canonicalStart, canonicalEnd);
        const second = Math.max(canonicalStart, canonicalEnd);
        const key = `${first}:${second}`;
        const edge = edges.get(key);
        if (edge) {
            if (edge.faceCount === 1) edge.normalB = faceNormal;
            edge.faceCount += 1;
            return;
        }
        edges.set(key, {
            startIndex,
            endIndex,
            normalA: faceNormal,
            normalB: faceNormal,
            faceCount: 1
        });
    }
}

/**
 * Returns true when the measured edge crease reaches the requested threshold.
 */
export function meetsCreaseThreshold(angleDegrees: number, thresholdDegrees: number): boolean {
    return angleDegrees >= thresholdDegrees;
}

/**
 * Validates mesh.
 */
function validateMesh(mesh: LineArtMesh): void {
    if (!mesh || typeof mesh !== "object") throw new TypeError("A line-art mesh is required.");
    if (!(mesh.positions instanceof Float32Array) || mesh.positions.length === 0) {
        throw new TypeError("Mesh positions must be a non-empty Float32Array.");
    }
    if (mesh.positions.length % 3 !== 0) {
        throw new RangeError("Mesh positions must contain complete XYZ vertices.");
    }
    if (!(mesh.indices instanceof Uint16Array || mesh.indices instanceof Uint32Array)) {
        throw new TypeError("Mesh indices must be a Uint16Array or Uint32Array.");
    }
    if (mesh.indices.length === 0 || mesh.indices.length % 3 !== 0) {
        throw new RangeError("Mesh indices must contain complete, non-empty triangles.");
    }
}

/**
 * Writes point.
 * @param index - Index of the item to process.
 */
function writePoint(
    positions: Float32Array,
    index: number,
    output: Float32Array,
    offset: number
): void {
    const positionOffset = index * 3;
    output[offset] = positions[positionOffset]!;
    output[offset + 1] = positions[positionOffset + 1]!;
    output[offset + 2] = positions[positionOffset + 2]!;
}

/**
 * Returns the angle between two face normals in degrees.
 */
function measureCreaseAngleDegrees(
    normalA: [number, number, number],
    normalB: [number, number, number]
): number {
    const cosine = Math.max(-1, Math.min(1, dot(normalA, normalB)));
    return (Math.acos(cosine) * 180) / Math.PI;
}

/**
 * Calculates face normal.
 * @param triangleIndex - Index of the item to process.
 */
function calculateFaceNormal(
    positions: Float32Array,
    indexA: number,
    indexB: number,
    indexC: number,
    triangleIndex: number
): [number, number, number] {
    const offsetA = indexA * 3;
    const offsetB = indexB * 3;
    const offsetC = indexC * 3;
    const ax = positions[offsetA]!;
    const ay = positions[offsetA + 1]!;
    const az = positions[offsetA + 2]!;
    const abX = positions[offsetB]! - ax;
    const abY = positions[offsetB + 1]! - ay;
    const abZ = positions[offsetB + 2]! - az;
    const acX = positions[offsetC]! - ax;
    const acY = positions[offsetC + 1]! - ay;
    const acZ = positions[offsetC + 2]! - az;
    const x = abY * acZ - abZ * acY;
    const y = abZ * acX - abX * acZ;
    const z = abX * acY - abY * acX;
    const length = Math.hypot(x, y, z);
    if (!Number.isFinite(length) || length < 1e-12) {
        throw new RangeError(`Triangle ${triangleIndex} has a degenerate or invalid face normal.`);
    }
    return [x / length, y / length, z / length];
}

/**
 * Returns the dot product of two vectors.
 */
function dot(a: [number, number, number], b: [number, number, number]): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
