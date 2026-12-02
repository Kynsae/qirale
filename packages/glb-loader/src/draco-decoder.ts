import type { DracoMeshDecoder, MeshAttribute, MeshGeometry } from "./types.js";

/**
 * Describes the draco status contract.
 */
interface DracoStatus {
    /**
     * Returns whether the Draco decoding operation succeeded.
     */
    ok(): boolean;
    /**
     * Returns the Draco decoding error message.
     */
    error_msg(): string;
}

/**
 * Describes the draco attribute contract.
 */
interface DracoAttribute {
    /**
     * Returns the number of components in the Draco attribute.
     */
    num_components(): number;
}

/**
 * Describes the draco buffer contract.
 */
interface DracoBuffer {
    /**
     * Initializes the Draco input buffer from encoded data.
     */
    Init(data: Int8Array, length: number): void;
}

/**
 * Describes the draco mesh contract.
 */
interface DracoMesh {
    /**
     * Returns the number of points in the decoded mesh.
     */
    num_points(): number;
    /**
     * Returns the number of faces in the decoded mesh.
     */
    num_faces(): number;
}

/**
 * Describes the draco decoder API contract.
 */
interface DracoDecoderApi {
    /**
     * Returns the encoded Draco geometry type.
     */
    GetEncodedGeometryType(buffer: DracoBuffer): number;
    /**
     * Decodes a Draco buffer into a triangle mesh.
     */
    DecodeBufferToMesh(buffer: DracoBuffer, mesh: DracoMesh): DracoStatus;
    /**
     * Returns the mesh attribute with the requested unique identifier.
     */
    GetAttributeByUniqueId(mesh: DracoMesh, uniqueId: number): DracoAttribute | null;
    /**
     * Copies an attribute array for every mesh point into the supplied memory.
     */
    GetAttributeDataArrayForAllPoints(
        mesh: DracoMesh,
        attribute: DracoAttribute,
        dataType: number,
        byteLength: number,
        pointer: number
    ): boolean;
    /**
     * Copies triangle indices into the supplied memory.
     */
    GetTrianglesUInt32Array(mesh: DracoMesh, byteLength: number, pointer: number): boolean;
}

/**
 * Describes the draco module contract.
 */
interface DracoModule {
    Decoder: new () => DracoDecoderApi;
    DecoderBuffer: new () => DracoBuffer;
    Mesh: new () => DracoMesh;
    TRIANGULAR_MESH: number;
    DT_FLOAT32: number;
    /**
     * Releases resources held by this object.
     * @param value - Value to use for this operation.
     */
    destroy(value: object): void;
    /**
     * Allocates a block of memory in the Draco module heap.
     */
    _malloc(byteLength: number): number;
    /**
     * Releases a block of memory in the Draco module heap.
     */
    _free(pointer: number): void;
    HEAPF32: Float32Array<ArrayBuffer>;
    HEAPU32: Uint32Array<ArrayBuffer>;
}

/**
 * Describes the draco module options contract.
 */
interface DracoModuleOptions {
    /**
     * Resolves a Draco decoder asset name to its URL.
     */
    locateFile(fileName: string): string;
}

/**
 * Defines the draco module factory type.
 */
type DracoModuleFactory = (options: DracoModuleOptions) => Promise<DracoModule>;
/**
 * Defines the draco global type.
 */
type DracoGlobal = typeof globalThis & { DracoDecoderModule?: DracoModuleFactory };

const decoderModulePromises = new Map<string, Promise<DracoModule>>();
const decoderScriptPromises = new Map<string, Promise<void>>();

/**
 * Decodes KHR_draco_mesh_compression triangle meshes using the package's local WASM runtime.
 */
export class DracoDecoder implements DracoMeshDecoder {
    private readonly baseUrl: URL;

    /**
     * Creates a new draco decoder instance.
     */
    constructor(decoderBaseUrl: string | URL) {
        this.baseUrl = normalizeBaseUrl(decoderBaseUrl);
    }

    /**
     * Decodes the supplied compressed geometry.
     */
    async decode(
        compressedData: Uint8Array,
        attributeIds: Record<string, number>
    ): Promise<MeshGeometry> {
        const module = await getDecoderModule(this.baseUrl);
        const input = new module.DecoderBuffer();
        const decoder = new module.Decoder();
        const mesh = new module.Mesh();
        const data = new Int8Array(
            compressedData.buffer,
            compressedData.byteOffset,
            compressedData.byteLength
        );

        try {
            input.Init(data, data.length);
            if (decoder.GetEncodedGeometryType(input) !== module.TRIANGULAR_MESH) {
                throw new Error("The Draco stream is not a triangle mesh.");
            }
            const status = decoder.DecodeBufferToMesh(input, mesh);
            if (!status.ok()) {
                throw new Error(`Draco could not decode the mesh: ${status.error_msg()}`);
            }
            const pointCount = mesh.num_points();
            if (!Number.isInteger(pointCount) || pointCount <= 0) {
                throw new Error("Draco decoded a mesh with no points.");
            }
            const faceCount = mesh.num_faces();
            if (!Number.isInteger(faceCount) || faceCount <= 0) {
                throw new Error("Draco decoded a mesh with no triangles.");
            }

            const attributes: MeshGeometry["attributes"] = {};
            for (const semantic in attributeIds) {
                if (!Object.hasOwn(attributeIds, semantic)) continue;
                attributes[semantic] = readAttribute(
                    module,
                    decoder,
                    mesh,
                    pointCount,
                    attributeIds[semantic]!,
                    semantic
                );
            }
            return {
                attributes,
                indices: readIndices(module, decoder, mesh, faceCount)
            };
        } finally {
            module.destroy(mesh);
            module.destroy(decoder);
            module.destroy(input);
        }
    }
}

/**
 * Normalizes base URL.
 * @param value - Value to use for this operation.
 */
function normalizeBaseUrl(value: string | URL): URL {
    const baseUrl =
        value instanceof URL
            ? new URL(value.href)
            : new URL(value, typeof document === "undefined" ? import.meta.url : document.baseURI);
    baseUrl.pathname = `${baseUrl.pathname.replace(/\/+$/, "")}/`;
    baseUrl.search = "";
    baseUrl.hash = "";
    return baseUrl;
}

/**
 * Reads attribute.
 */
function readAttribute(
    module: DracoModule,
    decoder: DracoDecoderApi,
    mesh: DracoMesh,
    pointCount: number,
    uniqueId: number,
    semantic: string
): MeshAttribute {
    const attribute = decoder.GetAttributeByUniqueId(mesh, uniqueId);
    if (!attribute) throw new Error(`The Draco stream does not contain ${semantic}.`);
    const itemSize = attribute.num_components();
    if (itemSize <= 0) {
        throw new Error(`The Draco stream contains an invalid ${semantic} attribute.`);
    }

    const valueCount = pointCount * itemSize;
    const byteLength = valueCount * Float32Array.BYTES_PER_ELEMENT;
    if (!Number.isSafeInteger(byteLength)) {
        throw new RangeError(`The decoded ${semantic} attribute is too large.`);
    }
    const pointer = module._malloc(byteLength);
    if (!pointer) throw new Error(`Could not allocate memory for ${semantic}.`);
    try {
        if (
            !decoder.GetAttributeDataArrayForAllPoints(
                mesh,
                attribute,
                module.DT_FLOAT32,
                byteLength,
                pointer
            )
        ) {
            throw new Error(`Draco could not read ${semantic}.`);
        }
        const values = new Float32Array(valueCount);
        values.set(module.HEAPF32.subarray(pointer >>> 2, (pointer >>> 2) + valueCount));
        return { itemSize, values };
    } finally {
        module._free(pointer);
    }
}

/**
 * Reads indices.
 */
function readIndices(
    module: DracoModule,
    decoder: DracoDecoderApi,
    mesh: DracoMesh,
    faceCount: number
): Uint32Array<ArrayBuffer> {
    const indexCount = faceCount * 3;
    const byteLength = indexCount * Uint32Array.BYTES_PER_ELEMENT;
    if (!Number.isSafeInteger(byteLength))
        throw new RangeError("The decoded indices are too large.");
    const pointer = module._malloc(byteLength);
    if (!pointer) throw new Error("Could not allocate the decoded mesh indices.");
    try {
        if (!decoder.GetTrianglesUInt32Array(mesh, byteLength, pointer)) {
            throw new Error("Draco could not read the mesh indices.");
        }
        const indices = new Uint32Array(indexCount);
        indices.set(module.HEAPU32.subarray(pointer >>> 2, (pointer >>> 2) + indexCount));
        return indices;
    } finally {
        module._free(pointer);
    }
}

/**
 * Returns decoder module.
 */
function getDecoderModule(baseUrl: URL): Promise<DracoModule> {
    const key = baseUrl.href;
    const cached = decoderModulePromises.get(key);
    if (cached) return cached;

    const modulePromise = loadDecoderScript(new URL("draco_wasm_wrapper.js", baseUrl))
        .then(() => {
            const factory = (globalThis as DracoGlobal).DracoDecoderModule;
            if (!factory) throw new Error("The Draco decoder script did not initialize.");
            return factory({ locateFile: (fileName) => new URL(fileName, baseUrl).href });
        })
        .catch((error: unknown) => {
            decoderModulePromises.delete(key);
            throw error;
        });
    decoderModulePromises.set(key, modulePromise);
    return modulePromise;
}

/**
 * Loads decoder script.
 */
function loadDecoderScript(scriptUrl: URL): Promise<void> {
    if (typeof document === "undefined") {
        return Promise.reject(new Error("The local Draco decoder requires a browser environment."));
    }
    if (!document.head) {
        return Promise.reject(
            new Error("The Draco decoder requires document.head to load its script.")
        );
    }

    const key = scriptUrl.href;
    const cached = decoderScriptPromises.get(key);
    if (cached) return cached;
    if ((globalThis as DracoGlobal).DracoDecoderModule) return Promise.resolve();

    const scriptPromise = new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = key;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => {
            script.remove();
            reject(new Error(`Could not load the Draco decoder script at ${key}.`));
        };
        document.head.append(script);
    }).catch((error: unknown) => {
        decoderScriptPromises.delete(key);
        throw error;
    });
    decoderScriptPromises.set(key, scriptPromise);
    return scriptPromise;
}
