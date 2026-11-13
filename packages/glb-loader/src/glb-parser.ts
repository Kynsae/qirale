import type { GltfBufferView, GltfDocument, ParsedGlb } from "./glb-document.model.js";

const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const JSON_CHUNK_TYPE = 0x4e4f534a;
const BINARY_CHUNK_TYPE = 0x004e4942;

/** Parses the GLB 2 container and exposes its embedded binary buffer views. */
export class GlbParser {
    parse(buffer: ArrayBuffer): ParsedGlb {
        if (buffer.byteLength < 12) {
            throw new Error("The model file is too short to be a GLB.");
        }

        const view = new DataView(buffer);
        if (view.getUint32(0, true) !== GLB_MAGIC) {
            throw new Error("The model file is not a binary glTF file.");
        }
        if (view.getUint32(4, true) !== GLB_VERSION) {
            throw new Error("Only GLB version 2 is supported.");
        }
        if (view.getUint32(8, true) !== buffer.byteLength) {
            throw new Error("The GLB header length does not match the downloaded file.");
        }

        const chunks = this.readChunks(buffer, view);
        const jsonChunk = chunks.get(JSON_CHUNK_TYPE);
        const binary = chunks.get(BINARY_CHUNK_TYPE);
        if (!jsonChunk || !binary) {
            throw new Error("The GLB must contain JSON and embedded binary data chunks.");
        }

        let document: GltfDocument;
        try {
            document = JSON.parse(new TextDecoder().decode(jsonChunk)) as GltfDocument;
        } catch {
            throw new Error("The GLB contains invalid glTF JSON.");
        }
        if (document.asset?.version !== "2.0") {
            throw new Error("The model file is not glTF 2.0.");
        }
        if ((document.buffers?.[0]?.byteLength ?? 0) > binary.byteLength) {
            throw new Error("The GLB binary chunk is shorter than its declared buffer.");
        }

        return { document, binary };
    }

    getBufferViewData(glb: ParsedGlb, bufferViewIndex: number): Uint8Array {
        const bufferView: GltfBufferView | undefined = glb.document.bufferViews?.[bufferViewIndex];
        if (!bufferView || (bufferView.buffer ?? 0) !== 0) {
            throw new Error(`The GLB contains an invalid binary buffer view (${bufferViewIndex}).`);
        }

        const start = bufferView.byteOffset ?? 0;
        const length = bufferView.byteLength ?? 0;
        if (length <= 0 || start < 0 || start + length > glb.binary.byteLength) {
            throw new Error(
                `The GLB contains an invalid binary range for buffer view ${bufferViewIndex}.`
            );
        }
        return glb.binary.subarray(start, start + length);
    }

    private readChunks(buffer: ArrayBuffer, view: DataView): Map<number, Uint8Array> {
        const chunks = new Map<number, Uint8Array>();
        let offset = 12;
        while (offset < buffer.byteLength) {
            if (offset + 8 > buffer.byteLength) {
                throw new Error("The GLB contains a truncated chunk header.");
            }
            const chunkLength = view.getUint32(offset, true);
            const chunkType = view.getUint32(offset + 4, true);
            const chunkStart = offset + 8;
            const chunkEnd = chunkStart + chunkLength;
            if (chunkEnd > buffer.byteLength) {
                throw new Error("The GLB contains a truncated data chunk.");
            }
            if (!chunks.has(chunkType)) {
                chunks.set(chunkType, new Uint8Array(buffer, chunkStart, chunkLength));
            }
            offset = chunkEnd;
        }
        return chunks;
    }
}
