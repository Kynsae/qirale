/**
 * Provides the value value.
 */
export const DRACO_EXTENSION_NAME = "KHR_draco_mesh_compression" as const;
/**
 * Provides the value value.
 */
export const WEBP_TEXTURE_EXTENSION_NAME = "EXT_texture_webp" as const;
/**
 * Provides the value value.
 */
export const TRIANGLES_PRIMITIVE_MODE = 4;

/**
 * Describes the gltf accessor contract.
 */
export interface GltfAccessor {
    count?: number;
    type?: string;
    componentType?: number;
}

/**
 * Describes the gltf buffer view contract.
 */
export interface GltfBufferView {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
}

/**
 * Describes the gltf buffer contract.
 */
export interface GltfBuffer {
    byteLength: number;
    uri?: string;
}

/**
 * Describes the draco primitive extension contract.
 */
export interface DracoPrimitiveExtension {
    bufferView?: number;
    attributes?: Record<string, number>;
}

/**
 * Describes the gltf primitive contract.
 */
export interface GltfPrimitive {
    mode?: number;
    attributes?: Record<string, number>;
    indices?: number;
    material?: number;
    extensions?: {
        [DRACO_EXTENSION_NAME]?: DracoPrimitiveExtension;
    };
}

/**
 * Describes the gltf texture info contract.
 */
export interface GltfTextureInfo {
    index?: number;
    texCoord?: number;
}

/**
 * Describes the gltf material contract.
 */
export interface GltfMaterial {
    pbrMetallicRoughness?: {
        baseColorFactor?: number[];
        baseColorTexture?: GltfTextureInfo;
    };
}

/**
 * Describes the gltf texture contract.
 */
export interface GltfTexture {
    source?: number;
    extensions?: {
        [WEBP_TEXTURE_EXTENSION_NAME]?: {
            source?: number;
        };
    };
}

/**
 * Describes the gltf image contract.
 */
export interface GltfImage {
    uri?: string;
    bufferView?: number;
    mimeType?: string;
}

/**
 * Describes the gltf document contract.
 */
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

/**
 * Describes the parsed GLB contract.
 */
export interface ParsedGlb {
    document: GltfDocument;
    binary: Uint8Array;
}
