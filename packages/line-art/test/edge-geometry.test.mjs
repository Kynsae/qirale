import assert from "node:assert/strict";
import test from "node:test";
import { buildEdgeGeometry, meetsCreaseThreshold } from "../dist/edge-geometry.js";

const EDGE_STRIDE = 14;

test("extracts shared coplanar edges and marks only the outer boundary", () => {
    const geometry = buildEdgeGeometry({
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
        indices: new Uint16Array([0, 1, 2, 0, 2, 3])
    });

    assert.equal(geometry.edgeCount, 5);
    const edges = readEdges(geometry.instances);
    assert.equal(edges.filter((edge) => edge.isBoundary).length, 4);
    const diagonal = findEdge(edges, [0, 0, 0], [1, 1, 0]);
    assert.equal(diagonal.isBoundary, false);
    assert.equal(diagonal.creaseAngleDegrees, 0);
});

test("measures a folded shared edge as a 90 degree crease", () => {
    const geometry = buildEdgeGeometry({
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2, 1, 0, 3])
    });

    const sharedEdge = findEdge(readEdges(geometry.instances), [0, 0, 0], [1, 0, 0]);
    assert.equal(sharedEdge.isBoundary, false);
    assert.ok(Math.abs(sharedEdge.creaseAngleDegrees - 90) < 0.0001);
});

test("welds duplicate vertices by exact position before finding adjacency", () => {
    const geometry = buildEdgeGeometry({
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2, 3, 4, 5])
    });

    const sharedEdge = findEdge(readEdges(geometry.instances), [0, 0, 0], [1, 0, 0]);
    assert.equal(sharedEdge.isBoundary, false);
    assert.ok(Math.abs(sharedEdge.creaseAngleDegrees - 90) < 0.0001);
});

test("applies inclusive crease thresholds at 0, 90, and 180 degrees", () => {
    assert.equal(meetsCreaseThreshold(0, 0), true);
    assert.equal(meetsCreaseThreshold(89.99, 90), false);
    assert.equal(meetsCreaseThreshold(90, 90), true);
    assert.equal(meetsCreaseThreshold(179.99, 180), false);
    assert.equal(meetsCreaseThreshold(180, 180), true);
});

test("rejects malformed mesh data", () => {
    assert.throws(
        () =>
            buildEdgeGeometry({
                positions: new Float32Array([0, 0, 0, Number.NaN, 0, 0, 0, 1, 0]),
                indices: new Uint16Array([0, 1, 2])
            }),
        /finite/
    );
    assert.throws(
        () =>
            buildEdgeGeometry({
                positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                indices: new Uint16Array([0, 1, 3])
            }),
        /outside/
    );
});

function readEdges(instances) {
    const edges = [];
    for (let offset = 0; offset < instances.length; offset += EDGE_STRIDE) {
        edges.push({
            start: Array.from(instances.slice(offset, offset + 3)),
            end: Array.from(instances.slice(offset + 3, offset + 6)),
            creaseAngleDegrees: instances[offset + 12],
            isBoundary: instances[offset + 13] === 1
        });
    }
    return edges;
}

function findEdge(edges, a, b) {
    const matches = edges.filter(
        (edge) =>
            (samePoint(edge.start, a) && samePoint(edge.end, b)) ||
            (samePoint(edge.start, b) && samePoint(edge.end, a))
    );
    assert.equal(matches.length, 1, `Expected exactly one edge from ${a} to ${b}`);
    return matches[0];
}

function samePoint(a, b) {
    return a.every((coordinate, index) => coordinate === b[index]);
}
