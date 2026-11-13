/** A floating-point vertex attribute with one to four components per vertex. */
export interface MeshAttribute {
    itemSize: number;
    values: Float32Array<ArrayBuffer>;
}

/** CPU-side triangle mesh data returned by {@link GlbLoader}. */
export interface MeshGeometry {
    attributes: Record<string, MeshAttribute>;
    indices: Uint32Array<ArrayBuffer>;
}

/** Decoder contract used by the loader; applications can inject an implementation for testing. */
export interface DracoMeshDecoder {
    decode(compressedData: Uint8Array, attributeIds: Record<string, number>): Promise<MeshGeometry>;
}

/** Runtime asset and decoder configuration. */
export interface GlbLoaderOptions {
    /** Base URL containing the Draco wrapper script and WebAssembly file. */
    decoderBaseUrl?: string | URL;
    /** Optional custom decoder implementation. */
    decoder?: DracoMeshDecoder;
}

/** Per-operation options shared by {@link GlbLoader.load} and {@link GlbLoader.parse}. */
export interface GlbLoadOptions {
    signal?: AbortSignal;
}
