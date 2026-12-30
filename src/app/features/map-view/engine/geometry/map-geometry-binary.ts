import type { LandMeshes } from "./map-geometry.model";

export const LAND_MESH_BINARY_VERSION = 1;

const HEADER_BYTES = 32;
const BINARY_MAGIC = "QMAP";

/** Reads the generated, little-endian land mesh payload without copying its arrays. */
export function parseLandMeshesBinary(buffer: ArrayBuffer): LandMeshes {
    if (buffer.byteLength < HEADER_BYTES) {
        throw new Error("The compiled map geometry file is truncated.");
    }

    const view = new DataView(buffer);
    const magic = String.fromCharCode(
        view.getUint8(0),
        view.getUint8(1),
        view.getUint8(2),
        view.getUint8(3)
    );
    if (magic !== BINARY_MAGIC || view.getUint32(4, true) !== LAND_MESH_BINARY_VERSION) {
        throw new Error("The compiled map geometry file has an unsupported format.");
    }

    const globeLength = view.getUint32(8, true);
    const mercatorLength = view.getUint32(12, true);
    const borderLength = view.getUint32(16, true);
    const globeBorderLength = view.getUint32(20, true);
    if (
        globeLength % 3 !== 0 ||
        mercatorLength % 2 !== 0 ||
        borderLength % 2 !== 0 ||
        globeBorderLength % 3 !== 0
    ) {
        throw new Error("The compiled map geometry file has invalid mesh lengths.");
    }

    let offset = HEADER_BYTES;
    const globeOffset = offset;
    offset += globeLength * Int16Array.BYTES_PER_ELEMENT;
    offset = (offset + 3) & ~3;
    const mercatorOffset = offset;
    offset += mercatorLength * Float32Array.BYTES_PER_ELEMENT;
    const borderOffset = offset;
    offset += borderLength * Float32Array.BYTES_PER_ELEMENT;
    const globeBorderOffset = offset;
    offset += globeBorderLength * Int16Array.BYTES_PER_ELEMENT;
    if (offset > buffer.byteLength) {
        throw new Error("The compiled map geometry file is truncated.");
    }

    if (isLittleEndian()) {
        return {
            globeSurface: new Int16Array(buffer, globeOffset, globeLength),
            mercatorSurface: new Float32Array(buffer, mercatorOffset, mercatorLength),
            countryBorderLines: new Float32Array(buffer, borderOffset, borderLength),
            countryBorderGeoLines: new Int16Array(buffer, globeBorderOffset, globeBorderLength)
        };
    }

    return {
        globeSurface: readInt16Array(view, globeOffset, globeLength),
        mercatorSurface: readFloat32Array(view, mercatorOffset, mercatorLength),
        countryBorderLines: readFloat32Array(view, borderOffset, borderLength),
        countryBorderGeoLines: readInt16Array(view, globeBorderOffset, globeBorderLength)
    };
}

function isLittleEndian(): boolean {
    return new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
}

function readInt16Array(view: DataView, offset: number, length: number): Int16Array {
    const values = new Int16Array(length);
    for (let index = 0; index < length; index += 1) {
        values[index] = view.getInt16(offset + index * Int16Array.BYTES_PER_ELEMENT, true);
    }
    return values;
}

function readFloat32Array(view: DataView, offset: number, length: number): Float32Array {
    const values = new Float32Array(length);
    for (let index = 0; index < length; index += 1) {
        values[index] = view.getFloat32(offset + index * Float32Array.BYTES_PER_ELEMENT, true);
    }
    return values;
}
