import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import { buildLandMeshes } from "../src/app/features/map-view/engine/geometry/land-mesh-builder";
import { LAND_MESH_BINARY_VERSION } from "../src/app/features/map-view/engine/geometry/map-geometry-binary";
import { parsePolygonShapefile } from "../src/app/features/map-view/engine/data/shapefile-parser";

const root = process.cwd();
const mapDataDirectory = join(root, "public/data/map");

const shapefile = await readFile(join(mapDataDirectory, "ne_50m_admin_0_countries.shp"));
const shapefileBuffer = shapefile.buffer.slice(
    shapefile.byteOffset,
    shapefile.byteOffset + shapefile.byteLength
);
const meshes = buildLandMeshes(parsePolygonShapefile(shapefileBuffer));

const header = Buffer.alloc(32);
header.write("QMAP", 0, "ascii");
header.writeUInt32LE(LAND_MESH_BINARY_VERSION, 4);
header.writeUInt32LE(meshes.globeSurface.length, 8);
header.writeUInt32LE(meshes.mercatorSurface.length, 12);
header.writeUInt32LE(meshes.countryBorderLines.length, 16);
header.writeUInt32LE(meshes.countryBorderGeoLines.length, 20);

const globeSurface = Buffer.from(
    meshes.globeSurface.buffer,
    meshes.globeSurface.byteOffset,
    meshes.globeSurface.byteLength
);
const mercatorSurface = Buffer.from(
    meshes.mercatorSurface.buffer,
    meshes.mercatorSurface.byteOffset,
    meshes.mercatorSurface.byteLength
);
const countryBorderLines = Buffer.from(
    meshes.countryBorderLines.buffer,
    meshes.countryBorderLines.byteOffset,
    meshes.countryBorderLines.byteLength
);
const countryBorderGeoLines = Buffer.from(
    meshes.countryBorderGeoLines.buffer,
    meshes.countryBorderGeoLines.byteOffset,
    meshes.countryBorderGeoLines.byteLength
);
const paddingBytes = (4 - ((header.length + globeSurface.length) % 4)) % 4;
const landMeshes = Buffer.concat([
    header,
    globeSurface,
    Buffer.alloc(paddingBytes),
    mercatorSurface,
    countryBorderLines,
    countryBorderGeoLines
]);
const compressedLandMeshes = gzipSync(landMeshes, { level: 9 });
await writeFile(join(mapDataDirectory, "land-meshes.bin.gz"), compressedLandMeshes);

console.log(`Generated map meshes (${compressedLandMeshes.byteLength} compressed bytes).`);
