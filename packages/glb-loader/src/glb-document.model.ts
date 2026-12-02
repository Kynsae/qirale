export const DRACO_EXTENSION_NAME = "KHR_draco_mesh_compression" as const;
export const WEBP_TEXTURE_EXTENSION_NAME = "EXT_texture_webp" as const;
export const TRIANGLES_PRIMITIVE_MODE = 4;

export interface GltfAccessor {
    count?: number;
    type?: string;
    componentType?: number;
}

export interface GltfBufferView {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
}

export interface GltfBuffer {
    byteLength: number;
    uri?: string;
}

export interface DracoPrimitiveExtension {
    bufferView?: number;
    attributes?: Record<string, number>;
}

export interface GltfPrimitive {
    mode?: number;
    attributes?: Record<string, number>;
    indices?: number;
    material?: number;
    extensions?: {
        [DRACO_EXTENSION_NAME]?: DracoPrimitiveExtension;
    };
}

export interface GltfTextureInfo {
    index?: number;
    texCoord?: number;
}

export interface GltfMaterial {
    pbrMetallicRoughness?: {
        baseColorFactor?: number[];
        baseColorTexture?: GltfTextureInfo;
    };
}

export interface GltfTexture {
    source?: number;
    extensions?: {
        [WEBP_TEXTURE_EXTENSION_NAME]?: {
            source?: number;
        };
    };
}

export interface GltfImage {
    uri?: string;
    bufferView?: number;
    mimeType?: string;
}

export interface GltfDocument {
    asset?: { version?: string };
    extensionsUsed?: string[];
    extensionsRequired?: string[];
    buffers?: GltfBuffer[];
    bufferViews?: GltfBufferView[];
    accessors?: GltfAccessor[];
    meshes?: Array<{ primitives?: GltfPrimitive[] }>;
    materials?: GltfMaterial[];
    textures?: GltfTexture[];
    images?: GltfImage[];
}

export interface ParsedGlb {
    document: GltfDocument;
    binary: Uint8Array;
}
