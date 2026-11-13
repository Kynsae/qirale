import assert from "node:assert/strict";
import test from "node:test";
import { DRACO_EXTENSION_NAME } from "../dist/glb-document.model.js";
import { GlbLoader } from "../dist/glb-loader.js";
import { GlbParser } from "../dist/glb-parser.js";

const triangle = {
    attributes: {
        POSITION: { itemSize: 3, values: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) }
    },
    indices: new Uint32Array([0, 1, 2])
};

test("parses valid GLB 2 chunks and returns the embedded binary data", () => {
    const buffer = createGlb();
    const parsed = new GlbParser().parse(buffer);

    assert.equal(parsed.document.asset.version, "2.0");
    assert.deepEqual(Array.from(parsed.binary), [0xde, 0xad, 0xbe, 0xef]);
    assert.deepEqual(
        Array.from(new GlbParser().getBufferViewData(parsed, 0)),
        [0xde, 0xad, 0xbe, 0xef]
    );
});

test("rejects truncated, incorrectly identified, and invalid JSON files", () => {
    const parser = new GlbParser();
    assert.throws(() => parser.parse(new ArrayBuffer(10)), /too short/);

    const wrongMagic = createGlb();
    new DataView(wrongMagic).setUint32(0, 0, true);
    assert.throws(() => parser.parse(wrongMagic), /not a binary glTF/);

    const wrongVersion = createGlb();
    new DataView(wrongVersion).setUint32(4, 1, true);
    assert.throws(() => parser.parse(wrongVersion), /Only GLB version 2/);

    const wrongLength = createGlb();
    new DataView(wrongLength).setUint32(8, wrongLength.byteLength - 4, true);
    assert.throws(() => parser.parse(wrongLength), /length does not match/);

    const invalidJson = createGlb({ json: new TextEncoder().encode("{ invalid") });
    assert.throws(() => parser.parse(invalidJson), /invalid glTF JSON/);
});

test("rejects missing GLB chunks, truncated chunk headers, and truncated data", () => {
    const missingBinary = createGlb({ includeBinary: false });
    assert.throws(() => new GlbParser().parse(missingBinary), /must contain JSON and embedded/);

    const truncatedHeader = new ArrayBuffer(16);
    const header = new DataView(truncatedHeader);
    header.setUint32(0, 0x46546c67, true);
    header.setUint32(4, 2, true);
    header.setUint32(8, 16, true);
    assert.throws(() => new GlbParser().parse(truncatedHeader), /truncated chunk header/);

    const truncatedChunk = new ArrayBuffer(20);
    const chunkHeader = new DataView(truncatedChunk);
    chunkHeader.setUint32(0, 0x46546c67, true);
    chunkHeader.setUint32(4, 2, true);
    chunkHeader.setUint32(8, 20, true);
    chunkHeader.setUint32(12, 12, true);
    chunkHeader.setUint32(16, 0x4e4f534a, true);
    assert.throws(() => new GlbParser().parse(truncatedChunk), /truncated data chunk/);
});

test("validates embedded buffer view ranges", () => {
    const parsed = new GlbParser().parse(createGlb());
    assert.throws(() => new GlbParser().getBufferViewData(parsed, 3), /invalid binary buffer view/);

    parsed.document.bufferViews[0].byteOffset = 3;
    parsed.document.bufferViews[0].byteLength = 4;
    assert.throws(() => new GlbParser().getBufferViewData(parsed, 0), /invalid binary range/);
});

test("decodes a Draco primitive and generates missing vertex normals", async () => {
    const buffer = createGlb();
    const loader = new GlbLoader({ decoder: createDecoder() });
    const [mesh] = await loader.parse(buffer);

    assert.deepEqual(mesh.indices, triangle.indices);
    assert.deepEqual(mesh.attributes["POSITION"].values, triangle.attributes.POSITION.values);
    assert.deepEqual(
        mesh.attributes["NORMAL"].values,
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1])
    );
});

test("keeps provided normals and decodes all primitives in order", async () => {
    let decodeCount = 0;
    const decoder = {
        async decode() {
            decodeCount += 1;
            return {
                attributes: {
                    ...triangle.attributes,
                    NORMAL: { itemSize: 3, values: new Float32Array(9).fill(1) }
                },
                indices: triangle.indices
            };
        }
    };
    const buffer = createGlb({ primitiveCount: 2, withNormals: true });
    const meshes = await new GlbLoader({ decoder }).parse(buffer);

    assert.equal(decodeCount, 2);
    assert.equal(meshes.length, 2);
    assert.deepEqual(meshes[0].attributes["NORMAL"].values, new Float32Array(9).fill(1));
});

test("rejects unsupported primitive modes and missing Draco extensions", async () => {
    const unsupportedMode = createGlb({ mode: 1 });
    await assert.rejects(
        new GlbLoader({ decoder: createDecoder() }).parse(unsupportedMode),
        /not a triangle list/
    );

    const missingExtension = createGlb({ draco: false });
    await assert.rejects(
        new GlbLoader({ decoder: createDecoder() }).parse(missingExtension),
        /not Draco-compressed/
    );
});

test("rejects accessor count mismatches and out-of-range decoded indices", async () => {
    const wrongCount = createGlb({ positionCount: 4 });
    await assert.rejects(
        new GlbLoader({ decoder: createDecoder() }).parse(wrongCount),
        /does not match its glTF accessor/
    );

    const decoder = createDecoder({
        attributes: triangle.attributes,
        indices: new Uint32Array([0, 1, 3])
    });
    await assert.rejects(
        new GlbLoader({ decoder }).parse(createGlb()),
        /out-of-range vertex index/
    );
});

test("loads from a URL with the caller's abort signal", async () => {
    const buffer = createGlb();
    const originalFetch = globalThis.fetch;
    let requestedUrl;
    let requestedSignal;
    globalThis.fetch = async (input, init) => {
        requestedUrl = input;
        requestedSignal = init?.signal;
        return new Response(buffer);
    };
    const controller = new AbortController();
    try {
        const meshes = await new GlbLoader({ decoder: createDecoder() }).load("model.glb", {
            signal: controller.signal
        });
        assert.equal(requestedUrl, "model.glb");
        assert.equal(requestedSignal, controller.signal);
        assert.equal(meshes.length, 1);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("rejects HTTP failures and already-aborted operations", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 404 });
    try {
        await assert.rejects(
            new GlbLoader({ decoder: createDecoder() }).load("missing.glb"),
            /HTTP 404/
        );
    } finally {
        globalThis.fetch = originalFetch;
    }

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
        new GlbLoader({ decoder: createDecoder() }).parse(createGlb(), {
            signal: controller.signal
        }),
        { name: "AbortError" }
    );
});

function createDecoder(result = triangle) {
    return {
        async decode(compressedData, attributeIds) {
            assert.deepEqual(Array.from(compressedData), [0xde, 0xad, 0xbe, 0xef]);
            assert.deepEqual(attributeIds, { POSITION: 0 });
            return result;
        }
    };
}

function createGlb({
    json,
    includeBinary = true,
    mode,
    draco = true,
    primitiveCount = 1,
    withNormals = false,
    positionCount = 3
} = {}) {
    const binary = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const primitive = {
        ...(mode === undefined ? {} : { mode }),
        attributes: withNormals ? { POSITION: 0, NORMAL: 2 } : { POSITION: 0 },
        indices: 1,
        ...(draco
            ? {
                  extensions: {
                      [DRACO_EXTENSION_NAME]: {
                          bufferView: 0,
                          attributes: { POSITION: 0 }
                      }
                  }
              }
            : {})
    };
    const document = {
        asset: { version: "2.0" },
        buffers: [{ byteLength: binary.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binary.byteLength }],
        accessors: [
            { count: positionCount, type: "VEC3" },
            { count: 3, type: "SCALAR" },
            { count: positionCount, type: "VEC3" }
        ],
        meshes: [{ primitives: Array.from({ length: primitiveCount }, () => primitive) }]
    };
    const jsonBytes = json ?? new TextEncoder().encode(JSON.stringify(document));
    const jsonLength = align4(jsonBytes.byteLength);
    const binaryLength = includeBinary ? align4(binary.byteLength) : 0;
    const totalLength = 12 + 8 + jsonLength + (includeBinary ? 8 + binaryLength : 0);
    const buffer = new ArrayBuffer(totalLength);
    const view = new DataView(buffer);
    let offset = 0;
    view.setUint32(offset, 0x46546c67, true);
    view.setUint32(offset + 4, 2, true);
    view.setUint32(offset + 8, totalLength, true);
    offset = writeChunk(view, offset + 12, jsonBytes, jsonLength, 0x4e4f534a, 0x20);
    if (includeBinary) writeChunk(view, offset, binary, binaryLength, 0x004e4942, 0);
    return buffer;
}

function writeChunk(view, offset, bytes, chunkLength, chunkType, paddingByte) {
    view.setUint32(offset, chunkLength, true);
    view.setUint32(offset + 4, chunkType, true);
    const chunk = new Uint8Array(view.buffer, offset + 8, chunkLength);
    chunk.fill(paddingByte);
    chunk.set(bytes);
    return offset + 8 + chunkLength;
}

function align4(value) {
    return (value + 3) & ~3;
}
