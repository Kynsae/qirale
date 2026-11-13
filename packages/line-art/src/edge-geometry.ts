import type { LineArtMesh } from "./types.js";

export const EDGE_INSTANCE_FLOATS = 14;

export interface EdgeGeometry {
    /** start(3), end(3), normalA(3), normalB(3), creaseAngle(1), boundary(1). */
    instances: Float32Array;
    edgeCount: number;
}

interface EdgeAdjacency {
    start: [number, number, number];
    end: [number, number, number];
    normalA: [number, number, number];
    normalB?: [number, number, number];
    faceCount: number;
}

/** Build one immutable GPU-ready instance per unique geometric edge. */
export function buildEdgeGeometry(mesh: LineArtMesh): EdgeGeometry {
    validateMesh(mesh);

    const vertexCount = mesh.positions.length / 3;
    const canonicalVertexIds = new Uint32Array(vertexCount);
    const vertexIdByPosition = new Map<string, number>();
    let nextVertexId = 0;
    for (let i = 0; i < vertexCount; i++) {
        const point = readPoint(mesh.positions, i);
        if (!point) throw new Error("The mesh contains incomplete position data.");
        const key = point.join(",");
        let id = vertexIdByPosition.get(key);
        if (id === undefined) {
            id = nextVertexId++;
            vertexIdByPosition.set(key, id);
        }
        canonicalVertexIds[i] = id;
    }

    const edges = new Map<string, EdgeAdjacency>();
    for (let i = 0; i < mesh.indices.length; i += 3) {
        const indexA = mesh.indices[i];
        const indexB = mesh.indices[i + 1];
        const indexC = mesh.indices[i + 2];
        if (indexA === undefined || indexB === undefined || indexC === undefined) continue;

        const pointA = readPoint(mesh.positions, indexA);
        const pointB = readPoint(mesh.positions, indexB);
        const pointC = readPoint(mesh.positions, indexC);
        if (!pointA || !pointB || !pointC) continue;
        const normal = calculateFaceNormal(pointA, pointB, pointC);
        if (!normal) continue;

        addEdge(indexA, indexB, pointA, pointB, normal);
        addEdge(indexB, indexC, pointB, pointC, normal);
        addEdge(indexC, indexA, pointC, pointA, normal);
    }

    const values: number[] = [];
    for (const edge of edges.values()) {
        const isBoundary = edge.faceCount !== 2;
        const normalB = edge.normalB ?? edge.normalA;
        const creaseAngleDegrees = isBoundary
            ? 0
            : measureCreaseAngleDegrees(edge.normalA, normalB);
        values.push(
            ...edge.start,
            ...edge.end,
            ...edge.normalA,
            ...normalB,
            creaseAngleDegrees,
            isBoundary ? 1 : 0
        );
    }

    return {
        instances: new Float32Array(values),
        edgeCount: values.length / EDGE_INSTANCE_FLOATS
    };

    function addEdge(
        startIndex: number,
        endIndex: number,
        start: [number, number, number],
        end: [number, number, number],
        faceNormal: [number, number, number]
    ): void {
        const canonicalStart = canonicalVertexIds[startIndex];
        const canonicalEnd = canonicalVertexIds[endIndex];
        if (canonicalStart === undefined || canonicalEnd === undefined) return;
        if (canonicalStart === canonicalEnd) return;

        const first = Math.min(canonicalStart, canonicalEnd);
        const second = Math.max(canonicalStart, canonicalEnd);
        const key = `${first}:${second}`;
        const edge = edges.get(key);
        if (edge) {
            edge.faceCount += 1;
            if (!edge.normalB) edge.normalB = faceNormal;
            return;
        }
        edges.set(key, { start, end, normalA: faceNormal, faceCount: 1 });
    }
}

/** Returns true when the measured edge crease reaches the requested threshold. */
export function meetsCreaseThreshold(angleDegrees: number, thresholdDegrees: number): boolean {
    return angleDegrees >= thresholdDegrees;
}

function validateMesh(mesh: LineArtMesh): void {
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
    for (const value of mesh.positions) {
        if (!Number.isFinite(value)) throw new RangeError("Mesh positions must be finite.");
    }
    const vertexCount = mesh.positions.length / 3;
    for (const index of mesh.indices) {
        if (index >= vertexCount)
            throw new RangeError("A mesh index is outside the positions array.");
    }
}

function readPoint(positions: Float32Array, index: number): [number, number, number] | undefined {
    const offset = index * 3;
    const x = positions[offset];
    const y = positions[offset + 1];
    const z = positions[offset + 2];
    if (x === undefined || y === undefined || z === undefined) return undefined;
    return [x, y, z];
}

function measureCreaseAngleDegrees(
    normalA: [number, number, number],
    normalB: [number, number, number]
): number {
    const cosine = Math.max(-1, Math.min(1, dot(normalA, normalB)));
    return (Math.acos(cosine) * 180) / Math.PI;
}

function calculateFaceNormal(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number]
): [number, number, number] | undefined {
    const abX = b[0] - a[0];
    const abY = b[1] - a[1];
    const abZ = b[2] - a[2];
    const acX = c[0] - a[0];
    const acY = c[1] - a[1];
    const acZ = c[2] - a[2];
    const x = abY * acZ - abZ * acY;
    const y = abZ * acX - abX * acZ;
    const z = abX * acY - abY * acX;
    const length = Math.hypot(x, y, z);
    if (length < 1e-12) return undefined;
    return [x / length, y / length, z / length];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
