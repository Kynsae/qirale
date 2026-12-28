import type { GltfBufferView, GltfDocument, ParsedGlb } from "./glb-document.model.js";

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const JSON_CHUNK_TYPE = 0x4e4f534a;
const BINARY_CHUNK_TYPE = 0x004e4942;

/**
 * Parses the GLB 2 container and exposes its embedded binary buffer views.
 */
export class GlbParser {
    /**
     * Parses the supplied input data.
     * @param buffer - Binary data to process.
     */
    public parse(buffer: ArrayBuffer): ParsedGlb {
        if (!buffer || typeof buffer !== "object" || !Number.isSafeInteger(buffer.byteLength)) {
            throw new TypeError("The GLB data must be an ArrayBuffer.");
        }
        if (typeof TextDecoder === "undefined") {
            throw new Error("The browser must provide TextDecoder to parse GLB JSON.");
        }
        if (buffer.byteLength < 12) {
            throw new Error("The model file is too short to be a GLB.");
        }

        let view: DataView;
        try {
            view = new DataView(buffer);
        } catch {
            throw new TypeError("The GLB data must be an ArrayBuffer.");
        }
        if (view.getUint32(0, true) !== GLB_MAGIC) {
            throw new Error("The model file is not a binary glTF file.");
        }
        if (view.getUint32(4, true) !== GLB_VERSION) {
            throw new Error("Only GLB version 2 is supported.");
        }
        if (view.getUint32(8, true) !== buffer.byteLength) {
            throw new Error("The GLB header length does not match the downloaded file.");
        }

        const { jsonChunk, binary } = this.readChunks(buffer, view);

        let document: GltfDocument;
        try {
            document = JSON.parse(
                new TextDecoder("utf-8", { fatal: true }).decode(jsonChunk)
            ) as GltfDocument;
        } catch {
            throw new Error("The GLB contains invalid glTF JSON.");
        }
        if (!document || typeof document !== "object" || Array.isArray(document)) {
            throw new Error("The GLB JSON root must be a glTF object.");
        }
        if (document.asset?.version !== "2.0") {
            throw new Error("The model file is not glTF 2.0.");
        }
        const bufferInfo = document.buffers?.[0];
        if (
            !bufferInfo ||
            !Number.isSafeInteger(bufferInfo.byteLength) ||
            bufferInfo.byteLength <= 0 ||
            bufferInfo.uri !== undefined
        ) {
            throw new Error("The GLB must declare its embedded binary buffer.");
        }
        const binaryPadding = binary.byteLength - bufferInfo.byteLength;
        if (binaryPadding < 0 || binaryPadding > 3) {
            throw new Error("The GLB binary chunk does not match its declared buffer length.");
        }
        for (let i = bufferInfo.byteLength; i < binary.byteLength; i++) {
            if (binary[i] !== 0) throw new Error("The GLB binary chunk has invalid padding.");
        }

        return { document, binary: binary.subarray(0, bufferInfo.byteLength) };
    }

    /**
     * Returns buffer view data.
     * @param bufferViewIndex - Index of the item to process.
     */
    public getBufferViewData(glb: ParsedGlb, bufferViewIndex: number): Uint8Array {
        if (!Number.isInteger(bufferViewIndex) || bufferViewIndex < 0) {
            throw new Error(`The GLB contains an invalid binary buffer view (${bufferViewIndex}).`);
        }
        const bufferView: GltfBufferView | undefined = glb.document.bufferViews?.[bufferViewIndex];
        if (!bufferView || bufferView.buffer !== 0) {
            throw new Error(`The GLB contains an invalid binary buffer view (${bufferViewIndex}).`);
        }

        const start = bufferView.byteOffset === undefined ? 0 : bufferView.byteOffset;
        const length = bufferView.byteLength;
        if (
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(length) ||
            start < 0 ||
            length <= 0 ||
            start > glb.binary.byteLength ||
            length > glb.binary.byteLength - start
        ) {
            throw new Error(
                `The GLB contains an invalid binary range for buffer view ${bufferViewIndex}.`
            );
        }
        return glb.binary.subarray(start, start + length);
    }

    /**
     * Reads and validates the JSON and binary chunks in a GLB buffer.
     */
    private readChunks(
        buffer: ArrayBuffer,
        view: DataView
    ): { jsonChunk: Uint8Array; binary: Uint8Array } {
        let offset = 12;
        let chunkIndex = 0;
        let jsonChunk: Uint8Array | undefined;
        let binary: Uint8Array | undefined;
        while (offset < buffer.byteLength) {
            if (offset + 8 > buffer.byteLength) {
                throw new Error("The GLB contains a truncated chunk header.");
            }
            const chunkLength = view.getUint32(offset, true);
            const chunkType = view.getUint32(offset + 4, true);
            if (chunkLength % 4 !== 0) throw new Error("The GLB contains an unaligned chunk.");
            const chunkStart = offset + 8;
            const chunkEnd = chunkStart + chunkLength;
            if (chunkEnd > buffer.byteLength) {
                throw new Error("The GLB contains a truncated data chunk.");
            }
            if (chunkIndex === 0 && chunkType !== JSON_CHUNK_TYPE) {
                throw new Error("The GLB JSON chunk must be first.");
            }
            if (chunkIndex === 1 && chunkType !== BINARY_CHUNK_TYPE) {
                throw new Error("The GLB binary chunk must be second.");
            }
            if (chunkType === JSON_CHUNK_TYPE) {
                if (jsonChunk) throw new Error("The GLB contains duplicate JSON chunks.");
                jsonChunk = new Uint8Array(buffer, chunkStart, chunkLength);
            } else if (chunkType === BINARY_CHUNK_TYPE) {
                if (binary) throw new Error("The GLB contains duplicate binary chunks.");
                binary = new Uint8Array(buffer, chunkStart, chunkLength);
            }
            offset = chunkEnd;
            chunkIndex += 1;
        }
        if (!jsonChunk || !binary) {
            throw new Error("The GLB must contain JSON and embedded binary data chunks.");
        }
        return { jsonChunk, binary };
    }
}
