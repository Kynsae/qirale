/**
 * A floating-point vertex attribute with one to four components per vertex.
 */
export interface MeshAttribute {
    itemSize: number;
    values: Float32Array<ArrayBuffer>;
}

/**
 * CPU-side triangle mesh data returned by {@link GlbLoader}.
 */
export interface MeshGeometry {
    attributes: Record<string, MeshAttribute>;
    indices: Uint32Array<ArrayBuffer>;
    material?: MeshMaterial;
}

/**
 * Base-color material data used to color a surface and set its opacity.
 */
export interface MeshMaterial {
    /** Surface color and opacity. The viewer scales the alpha component for whole-surface opacity. */
    baseColorFactor: [number, number, number, number];
    baseColorTexture?: MeshTexture;
}

/**
 * Encoded glTF image data and the UV set used to sample it.
 */
export interface MeshTexture {
    data: Uint8Array<ArrayBuffer>;
    mimeType: string;
    texCoord: number;
}

/**
 * Decoder contract used by the loader; applications can provide their own implementation.
 */
export interface DracoMeshDecoder {
    /**
     * Decodes the supplied compressed geometry.
     */
    decode(compressedData: Uint8Array, attributeIds: Record<string, number>): Promise<MeshGeometry>;
}

/**
 * Runtime asset and decoder configuration.
 */
export interface GlbLoaderOptions {
    /**
     * Base URL containing the Draco wrapper script and WebAssembly file.
     */
    decoderBaseUrl?: string | URL;
    /**
     * Optional custom decoder implementation.
     */
    decoder?: DracoMeshDecoder;
}

/**
 * Per-operation options shared by {@link GlbLoader.load} and {@link GlbLoader.parse}.
 */
export interface GlbLoadOptions {
    signal?: AbortSignal;
}
