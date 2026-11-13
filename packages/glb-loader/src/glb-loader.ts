import {
    DRACO_EXTENSION_NAME,
    TRIANGLES_PRIMITIVE_MODE,
    type GltfPrimitive,
    type ParsedGlb
} from "./glb-document.model.js";
import { DracoDecoder } from "./draco-decoder.js";
import { GlbParser } from "./glb-parser.js";
import type {
    DracoMeshDecoder,
    GlbLoadOptions,
    GlbLoaderOptions,
    MeshAttribute,
    MeshGeometry
} from "./types.js";

/** Loads GLB 2.0 files containing Draco-compressed triangle primitives. */
export class GlbLoader {
    private readonly parser = new GlbParser();
    private readonly decoder: DracoMeshDecoder;

    constructor(options: GlbLoaderOptions = {}) {
        this.decoder =
            options.decoder ?? new DracoDecoder(options.decoderBaseUrl ?? defaultDecoderBaseUrl());
    }

    /** Fetches a GLB URL and decodes its mesh primitives. Relative URLs use the host's base URL. */
    async load(source: string | URL, options: GlbLoadOptions = {}): Promise<MeshGeometry[]> {
        this.throwIfAborted(options.signal);
        const requestOptions: RequestInit = options.signal ? { signal: options.signal } : {};
        const response = await fetch(source, requestOptions);
        if (!response.ok) {
            throw new Error(`Could not load the model (HTTP ${response.status}).`);
        }

        return this.parse(await response.arrayBuffer(), options);
    }

    /** Parses and decodes an existing GLB buffer without performing a network request. */
    async parse(buffer: ArrayBuffer, options: GlbLoadOptions = {}): Promise<MeshGeometry[]> {
        this.throwIfAborted(options.signal);
        const glb = this.parser.parse(buffer);
        const primitives = (glb.document.meshes ?? []).flatMap((mesh) => mesh.primitives ?? []);
        if (primitives.length === 0) throw new Error("The GLB contains no mesh primitives.");

        const geometries: MeshGeometry[] = [];
        for (const [index, primitive] of primitives.entries()) {
            this.throwIfAborted(options.signal);
            geometries.push(await this.loadPrimitive(glb, primitive, index));
            this.throwIfAborted(options.signal);
        }
        return geometries;
    }

    private async loadPrimitive(
        glb: ParsedGlb,
        primitive: GltfPrimitive,
        index: number
    ): Promise<MeshGeometry> {
        if ((primitive.mode ?? TRIANGLES_PRIMITIVE_MODE) !== TRIANGLES_PRIMITIVE_MODE) {
            throw new Error(`Mesh primitive ${index + 1} is not a triangle list.`);
        }
        const extension = primitive.extensions?.[DRACO_EXTENSION_NAME];
        if (!extension?.attributes || typeof extension.bufferView !== "number") {
            throw new Error(
                `Mesh primitive ${index + 1} is not Draco-compressed or has an invalid extension.`
            );
        }

        const compressedData = this.parser.getBufferViewData(glb, extension.bufferView);
        const decoded = await this.decoder.decode(compressedData, extension.attributes);
        this.validateAccessors(glb, primitive, decoded, index);
        return ensureRenderableGeometry(decoded, index);
    }

    private validateAccessors(
        glb: ParsedGlb,
        primitive: GltfPrimitive,
        decoded: MeshGeometry,
        primitiveIndex: number
    ): void {
        if (!decoded || !decoded.attributes || !(decoded.indices instanceof Uint32Array)) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} decoded to invalid geometry data.`
            );
        }
        for (const [semantic, attribute] of Object.entries(decoded.attributes)) {
            if (
                !(attribute.values instanceof Float32Array) ||
                !Number.isInteger(attribute.itemSize) ||
                attribute.itemSize <= 0 ||
                attribute.values.length % attribute.itemSize !== 0
            ) {
                throw new Error(
                    `Decoded ${semantic} data for mesh primitive ${primitiveIndex + 1} is invalid.`
                );
            }
            const accessorIndex = primitive.attributes?.[semantic];
            const accessor =
                typeof accessorIndex === "number"
                    ? glb.document.accessors?.[accessorIndex]
                    : undefined;
            if (!accessor || accessor.count !== attribute.values.length / attribute.itemSize) {
                throw new Error(
                    `Decoded ${semantic} data for mesh primitive ${primitiveIndex + 1} does not match its glTF accessor.`
                );
            }
        }

        if (typeof primitive.indices !== "number") {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} does not declare triangle indices.`
            );
        }
        const indexAccessor = glb.document.accessors?.[primitive.indices];
        if (!indexAccessor || indexAccessor.count !== decoded.indices.length) {
            throw new Error(
                `Decoded indices for mesh primitive ${primitiveIndex + 1} do not match its glTF accessor.`
            );
        }
    }

    private throwIfAborted(signal?: AbortSignal): void {
        if (signal?.aborted) throw new DOMException("Model loading was canceled.", "AbortError");
    }
}

function defaultDecoderBaseUrl(): URL {
    return new URL("../assets/draco/", import.meta.url);
}

function ensureRenderableGeometry(decoded: MeshGeometry, index: number): MeshGeometry {
    const positions = decoded.attributes["POSITION"];
    if (!positions || positions.itemSize !== 3 || positions.values.length === 0) {
        throw new Error(`Mesh primitive ${index + 1} is missing three-component positions.`);
    }
    if (
        !(decoded.indices instanceof Uint32Array) ||
        decoded.indices.length === 0 ||
        decoded.indices.length % 3 !== 0
    ) {
        throw new Error(`Mesh primitive ${index + 1} has invalid triangle indices.`);
    }
    for (const value of decoded.indices) {
        if (value >= positions.values.length / positions.itemSize) {
            throw new Error(`Mesh primitive ${index + 1} contains an out-of-range vertex index.`);
        }
    }

    const attributes = { ...decoded.attributes };
    const normals = attributes["NORMAL"];
    if (normals && normals.itemSize !== 3) {
        throw new Error(`Mesh primitive ${index + 1} has invalid vertex normals.`);
    }
    if (!normals) attributes["NORMAL"] = createVertexNormals(positions, decoded.indices);

    return { attributes, indices: decoded.indices };
}

function createVertexNormals(positions: MeshAttribute, indices: Uint32Array): MeshAttribute {
    const normals = new Float32Array(positions.values.length);
    for (let i = 0; i < indices.length; i += 3) {
        const indexA = indices[i];
        const indexB = indices[i + 1];
        const indexC = indices[i + 2];
        if (indexA === undefined || indexB === undefined || indexC === undefined) continue;
        const ia = indexA * 3;
        const ib = indexB * 3;
        const ic = indexC * 3;
        const ax = positions.values[ia];
        const ay = positions.values[ia + 1];
        const az = positions.values[ia + 2];
        const bx = positions.values[ib];
        const by = positions.values[ib + 1];
        const bz = positions.values[ib + 2];
        const cx = positions.values[ic];
        const cy = positions.values[ic + 1];
        const cz = positions.values[ic + 2];
        if (
            ax === undefined ||
            ay === undefined ||
            az === undefined ||
            bx === undefined ||
            by === undefined ||
            bz === undefined ||
            cx === undefined ||
            cy === undefined ||
            cz === undefined
        ) {
            continue;
        }

        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const acx = cx - ax;
        const acy = cy - ay;
        const acz = cz - az;
        const nx = aby * acz - abz * acy;
        const ny = abz * acx - abx * acz;
        const nz = abx * acy - aby * acx;
        addVector(normals, ia, nx, ny, nz);
        addVector(normals, ib, nx, ny, nz);
        addVector(normals, ic, nx, ny, nz);
    }

    for (let i = 0; i < normals.length; i += 3) {
        const x = normals[i] ?? 0;
        const y = normals[i + 1] ?? 0;
        const z = normals[i + 2] ?? 0;
        const length = Math.hypot(x, y, z) || 1;
        normals[i] = x / length;
        normals[i + 1] = y / length;
        normals[i + 2] = z / length;
    }
    return { itemSize: 3, values: normals };
}

function addVector(target: Float32Array, offset: number, x: number, y: number, z: number): void {
    target[offset] = (target[offset] ?? 0) + x;
    target[offset + 1] = (target[offset + 1] ?? 0) + y;
    target[offset + 2] = (target[offset + 2] ?? 0) + z;
}
