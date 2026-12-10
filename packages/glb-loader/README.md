# `@satview/glb-loader`

A private, framework-independent browser package for parsing GLB 2.0 files that use the
`KHR_draco_mesh_compression` extension on triangle primitives. It has no runtime npm dependencies.
The official Draco WebAssembly decoder and its Apache-2.0 license are included in `assets/draco/`.

## Local installation

This package is private and is not published to a registry. In this repository it is an npm
workspace dependency:

```sh
npm install
npm run build:glb-loader
```

For another local project, build and install it from the repository:

```sh
cd /path/to/satview/packages/glb-loader
npm run build
cd /path/to/your-project
npm install /path/to/satview/packages/glb-loader
```

The package is ESM and includes generated JavaScript, TypeScript declarations, and Draco runtime
assets. It uses the browser Fetch API and loads the decoder wrapper script when a Draco mesh is first
decoded.

## API

```ts
import { GlbLoader } from "@satview/glb-loader";
import type { MeshGeometry } from "@satview/glb-loader";

const loader = new GlbLoader({
    decoderBaseUrl: new URL("assets/draco/", document.baseURI)
});

// Fetch a URL relative to the host page.
const meshes: MeshGeometry[] = await loader.load("models/satellite.glb");
```

```ts
// If the caller already has GLB bytes, pass them as an ArrayBuffer.
declare const glbArrayBuffer: ArrayBuffer;
const parsedMeshes = await loader.parse(glbArrayBuffer);
```

The `decoderBaseUrl` is optional. Without it, the loader resolves `assets/draco/` relative to the
installed package ESM entry point. Supply a URL when the host copies package assets to a public
directory, uses a deployment base path, or otherwise serves them from another location. The
directory must contain `draco_wasm_wrapper.js` and `draco_decoder.wasm`.

### Mesh output

Each GLB mesh primitive returns one `MeshGeometry`:

- `attributes` maps glTF semantics such as `POSITION`, `NORMAL`, and `TEXCOORD_0` to a component
  count (`itemSize`) and `Float32Array` values.
- `indices` is a `Uint32Array` of triangle vertex indices.
- `material` includes the PBR base-color factor and texture when present. The viewer multiplies the
  texture's RGB by the factor's RGB and uses 40% of the factor's alpha as the opacity for the whole
  surface. Alpha in the image itself is ignored. Embedded GLB images and URI images are supported,
  including images selected by `EXT_texture_webp`.
- Missing normals are generated from the decoded positions and triangle indices.

Meshes are returned in glTF mesh/primitive order. The package does not upload buffers or apply scene
node transforms; those remain the renderer's responsibility.

### Supported input

Version one accepts binary GLB 2.0 containers with embedded binary data and Draco-compressed
triangle primitives. It validates chunk ranges, decoder attributes, accessor counts, and decoded
indices. It does not load textual `.gltf` files, external buffers, non-triangle primitives, or
uncompressed primitives.

`load()` accepts a string or `URL` and an optional `AbortSignal`. The signal cancels the fetch and
stops later primitive decoding; a Draco decode already in progress completes before cancellation is
reported. `parse()` accepts an `ArrayBuffer` and the same optional signal. Fetch, malformed-file,
unsupported-primitive, decoder, and validation failures reject with descriptive errors.

## Angular asset setup

The satellite viewer copies the package's Draco assets into `/assets/draco/` through the Angular
assets configuration and passes `new URL("assets/draco/", document.baseURI)` as `decoderBaseUrl`.
Other projects should use their bundler's static-asset copy feature to copy
`node_modules/@satview/glb-loader/assets/draco/` to a public directory, then pass that directory URL
to `GlbLoader`. This keeps asset routing under the host application's control.

## Development

From the repository root:

```sh
npm run build:glb-loader
npm run build
npm pack --dry-run --workspace=@satview/glb-loader
```
