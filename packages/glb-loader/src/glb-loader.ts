import {
    DRACO_EXTENSION_NAME,
    TRIANGLES_PRIMITIVE_MODE,
    WEBP_TEXTURE_EXTENSION_NAME,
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
    MeshGeometry,
    MeshMaterial,
    MeshTexture
} from "./types.js";

/**
 * Loads GLB 2.0 files containing Draco-compressed triangle primitives.
 */
export class GlbLoader {
    private readonly parser = new GlbParser();
    private readonly decoder: DracoMeshDecoder;

    /**
     * Creates a new GLB loader instance.
     * @param options - Options that configure this operation.
     */
    public constructor(options: GlbLoaderOptions = {}) {
        if (!options || typeof options !== "object") {
            throw new TypeError("GLB loader options must be an object.");
        }
        if (options.decoder !== undefined) {
            if (!options.decoder || typeof options.decoder.decode !== "function") {
                throw new TypeError("A custom Draco decoder must provide decode().");
            }
            this.decoder = options.decoder;
        } else {
            const decoderBaseUrl =
                options.decoderBaseUrl === undefined
                    ? defaultDecoderBaseUrl()
                    : options.decoderBaseUrl;
            if (typeof decoderBaseUrl !== "string" && !(decoderBaseUrl instanceof URL)) {
                throw new TypeError("decoderBaseUrl must be a string or URL.");
            }
            this.decoder = new DracoDecoder(decoderBaseUrl);
        }
    }

    /**
     * Fetches a GLB URL and decodes its mesh primitives. Relative URLs use the host's base URL.
     */
    public async load(source: string | URL, options: GlbLoadOptions = {}): Promise<MeshGeometry[]> {
        this.throwIfAborted(options.signal);
        if (typeof fetch !== "function") throw new Error("The browser Fetch API is required.");
        const response = await fetch(
            source,
            options.signal ? { signal: options.signal } : undefined
        );
        if (!response.ok) {
            throw new Error(`Could not load the model (HTTP ${response.status}).`);
        }

        const resourceBase = response.url || (typeof source === "string" ? source : source.href);
        return this.parseBuffer(await response.arrayBuffer(), options, resourceBase);
    }

    /**
     * Parses and decodes an existing GLB buffer without performing a network request.
     */
    public async parse(buffer: ArrayBuffer, options: GlbLoadOptions = {}): Promise<MeshGeometry[]> {
        return this.parseBuffer(buffer, options);
    }

    /**
     * Parses a GLB buffer and decodes its mesh primitives.
     */
    private async parseBuffer(
        buffer: ArrayBuffer,
        options: GlbLoadOptions,
        resourceBase?: string
    ): Promise<MeshGeometry[]> {
        this.throwIfAborted(options.signal);
        const glb = this.parser.parse(buffer);
        const meshes = glb.document.meshes;
        if (!Array.isArray(meshes) || meshes.length === 0) {
            throw new Error("The GLB contains no mesh primitives.");
        }

        const geometries: MeshGeometry[] = [];
        const materialCache = new Map<number, Promise<MeshMaterial>>();
        let primitiveIndex = 0;
        for (let meshIndex = 0; meshIndex < meshes.length; meshIndex++) {
            const mesh = meshes[meshIndex]!;
            if (!mesh || !Array.isArray(mesh.primitives) || mesh.primitives.length === 0) {
                throw new Error(`Mesh ${meshIndex + 1} has no primitives.`);
            }
            for (const primitive of mesh.primitives) {
                this.throwIfAborted(options.signal);
                const geometry = await this.loadPrimitive(glb, primitive, primitiveIndex);
                if (primitive.material === undefined) {
                    geometries.push(geometry);
                } else {
                    let material = materialCache.get(primitive.material);
                    if (!material) {
                        material = this.loadMaterial(
                            glb,
                            primitive.material,
                            primitiveIndex,
                            options.signal,
                            resourceBase
                        );
                        materialCache.set(primitive.material, material);
                    }
                    geometries.push({ ...geometry, material: await material });
                }
                primitiveIndex += 1;
                this.throwIfAborted(options.signal);
            }
        }
        return geometries;
    }

    /**
     * Loads a glTF material color and its optional texture.
     */
    private async loadMaterial(
        glb: ParsedGlb,
        materialIndex: number,
        primitiveIndex: number,
        signal?: AbortSignal,
        resourceBase?: string
    ): Promise<MeshMaterial> {
        const material = glb.document.materials?.[materialIndex];
        if (!Number.isInteger(materialIndex) || materialIndex < 0 || !material) {
            throw new Error(`Mesh primitive ${primitiveIndex + 1} references an invalid material.`);
        }

        const pbr = material.pbrMetallicRoughness;
        const baseColorFactor = readBaseColorFactor(pbr?.baseColorFactor, primitiveIndex);
        const textureInfo = pbr?.baseColorTexture;
        if (!textureInfo) return { baseColorFactor };

        const textureIndex = textureInfo.index;
        const texture = Number.isInteger(textureIndex)
            ? glb.document.textures?.[textureIndex!]
            : undefined;
        const source =
            texture?.extensions?.[WEBP_TEXTURE_EXTENSION_NAME]?.source ?? texture?.source;
        const image = Number.isInteger(source) ? glb.document.images?.[source!] : undefined;
        if (!texture || !image) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} references an invalid base-color texture.`
            );
        }
        const texCoord = textureInfo.texCoord ?? 0;
        if (!Number.isInteger(texCoord) || texCoord < 0) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} has an invalid texture coordinate set.`
            );
        }
        const baseColorTexture = await this.loadImage(
            glb,
            image,
            texCoord,
            signal,
            resourceBase,
            primitiveIndex
        );
        return { baseColorFactor, baseColorTexture };
    }

    /**
     * Loads embedded or external image data for a material texture.
     */
    private async loadImage(
        glb: ParsedGlb,
        image: NonNullable<ParsedGlb["document"]["images"]>[number],
        texCoord: number,
        signal: AbortSignal | undefined,
        resourceBase: string | undefined,
        primitiveIndex: number
    ): Promise<MeshTexture> {
        this.throwIfAborted(signal);
        let data: Uint8Array<ArrayBuffer>;
        let mimeType = image.mimeType;
        if (image.bufferView !== undefined) {
            if (typeof mimeType !== "string" || !mimeType.startsWith("image/")) {
                throw new Error(
                    `Mesh primitive ${primitiveIndex + 1} has an invalid base-color image type.`
                );
            }
            data = Uint8Array.from(this.parser.getBufferViewData(glb, image.bufferView));
        } else if (typeof image.uri === "string") {
            let uri: string;
            try {
                uri = resourceBase
                    ? new URL(image.uri, resourceBase).href
                    : new URL(image.uri).href;
            } catch {
                throw new Error(
                    `Mesh primitive ${primitiveIndex + 1} uses an external image that cannot be resolved without a model URL.`
                );
            }
            if (typeof fetch !== "function") throw new Error("The browser Fetch API is required.");
            const response = await fetch(uri, signal ? { signal } : undefined);
            if (!response.ok) {
                throw new Error(`Could not load the model texture (HTTP ${response.status}).`);
            }
            mimeType ??= response.headers.get("content-type")?.split(";")[0]?.trim();
            data = new Uint8Array(await response.arrayBuffer());
        } else {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} has an invalid base-color image.`
            );
        }

        if (typeof mimeType !== "string" || !mimeType.startsWith("image/")) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} has an invalid base-color image type.`
            );
        }
        return { data, mimeType, texCoord };
    }

    /**
     * Decodes a Draco-compressed glTF mesh primitive.
     */
    private async loadPrimitive(
        glb: ParsedGlb,
        primitive: GltfPrimitive,
        index: number
    ): Promise<MeshGeometry> {
        if (!primitive || typeof primitive !== "object") {
            throw new Error(`Mesh primitive ${index + 1} is invalid.`);
        }
        const mode = primitive.mode === undefined ? TRIANGLES_PRIMITIVE_MODE : primitive.mode;
        if (mode !== TRIANGLES_PRIMITIVE_MODE) {
            throw new Error(`Mesh primitive ${index + 1} is not a triangle list.`);
        }
        const extension = primitive.extensions?.[DRACO_EXTENSION_NAME];
        if (
            !extension?.attributes ||
            typeof extension.attributes !== "object" ||
            Array.isArray(extension.attributes) ||
            typeof extension.bufferView !== "number"
        ) {
            throw new Error(
                `Mesh primitive ${index + 1} is not Draco-compressed or has an invalid extension.`
            );
        }
        let hasAttributes = false;
        for (const semantic in extension.attributes) {
            if (!Object.hasOwn(extension.attributes, semantic)) continue;
            hasAttributes = true;
            const uniqueId = extension.attributes[semantic];
            if (typeof uniqueId !== "number" || !Number.isInteger(uniqueId) || uniqueId < 0) {
                throw new Error(`Mesh primitive ${index + 1} has an invalid Draco attribute ID.`);
            }
        }
        if (!hasAttributes) {
            throw new Error(`Mesh primitive ${index + 1} has no Draco attributes.`);
        }

        const compressedData = this.parser.getBufferViewData(glb, extension.bufferView);
        const decoded = await this.decoder.decode(compressedData, extension.attributes);
        this.validateAccessors(glb, primitive, decoded, index);
        return ensureRenderableGeometry(decoded, index);
    }

    /**
     * Checks decoded mesh attributes and indices against their glTF accessors.
     */
    private validateAccessors(
        glb: ParsedGlb,
        primitive: GltfPrimitive,
        decoded: MeshGeometry,
        primitiveIndex: number
    ): void {
        if (
            !decoded ||
            !decoded.attributes ||
            typeof decoded.attributes !== "object" ||
            Array.isArray(decoded.attributes) ||
            !(decoded.indices instanceof Uint32Array)
        ) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} decoded to invalid geometry data.`
            );
        }
        for (const semantic in decoded.attributes) {
            if (!Object.hasOwn(decoded.attributes, semantic)) continue;
            const attribute = decoded.attributes[semantic]!;
            if (
                !attribute ||
                typeof attribute !== "object" ||
                !(attribute.values instanceof Float32Array) ||
                !Number.isInteger(attribute.itemSize) ||
                attribute.itemSize < 1 ||
                attribute.itemSize > 4 ||
                attribute.values.length % attribute.itemSize !== 0
            ) {
                throw new Error(
                    `Decoded ${semantic} data for mesh primitive ${primitiveIndex + 1} is invalid.`
                );
            }
            const accessorIndex = primitive.attributes?.[semantic];
            const accessor =
                Number.isInteger(accessorIndex) && accessorIndex! >= 0
                    ? glb.document.accessors?.[accessorIndex!]
                    : undefined;
            if (!accessor || accessor.count !== attribute.values.length / attribute.itemSize) {
                throw new Error(
                    `Decoded ${semantic} data for mesh primitive ${primitiveIndex + 1} does not match its glTF accessor.`
                );
            }
        }

        const indexAccessorIndex = primitive.indices;
        if (
            typeof indexAccessorIndex !== "number" ||
            !Number.isInteger(indexAccessorIndex) ||
            indexAccessorIndex < 0
        ) {
            throw new Error(
                `Mesh primitive ${primitiveIndex + 1} does not declare triangle indices.`
            );
        }
        const indexAccessor = glb.document.accessors?.[indexAccessorIndex];
        if (!indexAccessor || indexAccessor.count !== decoded.indices.length) {
            throw new Error(
                `Decoded indices for mesh primitive ${primitiveIndex + 1} do not match its glTF accessor.`
            );
        }
    }

    /**
     * Throws an abort error when the load signal has been canceled.
     */
    private throwIfAborted(signal?: AbortSignal): void {
        if (signal?.aborted) throw new DOMException("Model loading was canceled.", "AbortError");
    }
}

/**
 * Returns the material base color, defaulting to white when none is provided.
 * @param primitiveIndex - Index of the item to process.
 */
function readBaseColorFactor(
    factor: number[] | undefined,
    primitiveIndex: number
): [number, number, number, number] {
    if (factor === undefined) return [1, 1, 1, 1];
    if (
        !Array.isArray(factor) ||
        factor.length !== 4 ||
        factor.some((component) => !Number.isFinite(component))
    ) {
        throw new Error(`Mesh primitive ${primitiveIndex + 1} has an invalid base-color factor.`);
    }
    return [factor[0]!, factor[1]!, factor[2]!, factor[3]!];
}

/**
 * Returns the URL of the bundled Draco decoder assets.
 */
function defaultDecoderBaseUrl(): URL {
    return new URL("../assets/draco/", import.meta.url);
}

/**
 * Validates decoded geometry and generates vertex normals when they are missing.
 * @param index - Index of the item to process.
 */
function ensureRenderableGeometry(decoded: MeshGeometry, index: number): MeshGeometry {
    const positions = decoded.attributes["POSITION"];
    if (!positions || positions.itemSize !== 3 || positions.values.length === 0) {
        throw new Error(`Mesh primitive ${index + 1} is missing three-component positions.`);
    }
    if (decoded.indices.length === 0 || decoded.indices.length % 3 !== 0) {
        throw new Error(`Mesh primitive ${index + 1} has invalid triangle indices.`);
    }
    for (let i = 0; i < decoded.indices.length; i++) {
        const value = decoded.indices[i]!;
        if (value >= positions.values.length / positions.itemSize) {
            throw new Error(`Mesh primitive ${index + 1} contains an out-of-range vertex index.`);
        }
    }
    for (let i = 0; i < positions.values.length; i++) {
        if (!Number.isFinite(positions.values[i])) {
            throw new Error(`Mesh primitive ${index + 1} contains a non-finite position.`);
        }
    }

    const normals = decoded.attributes["NORMAL"];
    if (normals && normals.itemSize !== 3) {
        throw new Error(`Mesh primitive ${index + 1} has invalid vertex normals.`);
    }
    if (normals) return decoded;
    return {
        indices: decoded.indices,
        attributes: {
            ...decoded.attributes,
            NORMAL: createVertexNormals(positions, decoded.indices)
        }
    };
}

/**
 * Calculates vertex normals from mesh positions and triangle indices.
 */
function createVertexNormals(positions: MeshAttribute, indices: Uint32Array): MeshAttribute {
    const normals = new Float32Array(positions.values.length);
    for (let i = 0; i < indices.length; i += 3) {
        const indexA = indices[i]!;
        const indexB = indices[i + 1]!;
        const indexC = indices[i + 2]!;
        const ia = indexA * 3;
        const ib = indexB * 3;
        const ic = indexC * 3;
        const ax = positions.values[ia]!;
        const ay = positions.values[ia + 1]!;
        const az = positions.values[ia + 2]!;
        const bx = positions.values[ib]!;
        const by = positions.values[ib + 1]!;
        const bz = positions.values[ib + 2]!;
        const cx = positions.values[ic]!;
        const cy = positions.values[ic + 1]!;
        const cz = positions.values[ic + 2]!;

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
        const x = normals[i]!;
        const y = normals[i + 1]!;
        const z = normals[i + 2]!;
        const length = Math.hypot(x, y, z);
        if (!Number.isFinite(length)) throw new Error("Generated vertex normals are invalid.");
        if (length > 0) {
            normals[i] = x / length;
            normals[i + 1] = y / length;
            normals[i + 2] = z / length;
        }
    }
    return { itemSize: 3, values: normals };
}

/**
 * Adds the supplied vector components to the target vector.
 */
function addVector(target: Float32Array, offset: number, x: number, y: number, z: number): void {
    target[offset] = target[offset]! + x;
    target[offset + 1] = target[offset + 1]! + y;
    target[offset + 2] = target[offset + 2]! + z;
}
