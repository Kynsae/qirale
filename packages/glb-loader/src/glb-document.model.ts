export const DRACO_EXTENSION_NAME = "KHR_draco_mesh_compression" as const;
export const TRIANGLES_PRIMITIVE_MODE = 4;

export interface GltfAccessor {
    count?: number;
    type?: string;
    componentType?: number;
}

export interface GltfBufferView {
    buffer?: number;
    byteOffset?: number;
    byteLength?: number;
}

export interface DracoPrimitiveExtension {
    bufferView?: number;
    attributes?: Record<string, number>;
}

export interface GltfPrimitive {
    mode?: number;
    attributes?: Record<string, number>;
    indices?: number;
    extensions?: {
        [DRACO_EXTENSION_NAME]?: DracoPrimitiveExtension;
    };
}

export interface GltfDocument {
    asset?: { version?: string };
    extensionsUsed?: string[];
    extensionsRequired?: string[];
    buffers?: Array<{ byteLength?: number }>;
    bufferViews?: GltfBufferView[];
    accessors?: GltfAccessor[];
    meshes?: Array<{ primitives?: GltfPrimitive[] }>;
}

export interface ParsedGlb {
    document: GltfDocument;
    binary: Uint8Array;
}
