# `@satview/line-art`

A private, framework-independent WebGL2 effect for drawing mesh boundaries, view silhouettes, and
crease strokes. It has no runtime dependencies and does not create or own a WebGL context. The
effect owns its shaders, vertex arrays and GPU buffers; the caller owns the context, scene, and depth
texture.

## Local installation

This package is private and is not published to a registry. In this repository it is an npm
workspace dependency. From the repository root, run:

```sh
npm install
npm run build:line-art
```

For another local project, build this package and add its directory as a file dependency:

```sh
cd /path/to/satview/packages/line-art
npm run build
cd /path/to/your-project
npm install /path/to/satview/packages/line-art
```

The package requires a browser with WebGL2. It is an ESM package and ships generated JavaScript
and TypeScript declarations in `dist/`.

## API

```ts
import { LineArtEffect } from "@satview/line-art";
import type { LineArtFrame, LineArtMesh } from "@satview/line-art";

const meshes: LineArtMesh[] = [
    {
        positions: new Float32Array([/* xyz xyz ... */]),
        indices: new Uint16Array([/* triangle vertex indices ... */])
    }
];

const effect = new LineArtEffect(gl, meshes, {
    creaseThresholdDegrees: 90,
    lineWidth: 1.0
});

effect.setOptions({ creaseThresholdDegrees: 110 });
effect.render(frame);
effect.dispose();
```

`render(frame)` saves and restores the WebGL state it changes. A host that owns and manages the
context can skip those state queries with `render(frame, { preserveState: false })`; the host must
then establish the state required by its next render pass.

For overlapping strokes without accumulating opacity, render into a cleared transparent color
target with `maxCoverage: true`, then composite its premultiplied color over the scene. This mode
uses the WebGL maximum blend equation; the host owns the target and compositing pass.

To reveal strokes from bottom to top, pass `reveal: { minY, maxY, progress }` in the render
options. The bounds are in model-local coordinates and progress runs from 0 (hidden) to 1 (fully
visible). Omitting `reveal` draws all strokes.

`LineArtMesh.positions` contains model-local XYZ values. Indices must describe non-empty triangles
and use `Uint16Array` or `Uint32Array`. Degenerate triangles are ignored when building strokes. Mesh
boundaries and view silhouettes are always eligible for strokes. The crease threshold only controls
shared edges with two adjacent faces.

### Options

| Option                   |           Default | Meaning                                                                           |
| ------------------------ | ----------------: | --------------------------------------------------------------------------------- |
| `creaseThresholdDegrees` |             `180` | Draw a shared edge when its face-normal angle is at least this value (`0`–`180`). |
| `color`                  | `[0.5, 0.5, 0.5]` | Normalized RGB stroke color.                                                      |
| `lineWidth`              |             `0.9` | Fixed stroke width in CSS pixels.                                                 |
| `visibleOpacity`         |             `0.9` | Opacity for strokes visible against the scene depth.                              |
| `occludedOpacity`        |             `0.3` | Opacity for strokes behind scene geometry.                                        |

`setOptions()` accepts any subset of these settings and validates the full resulting option set.
Invalid values throw a `TypeError` or `RangeError` with a descriptive message.

### Render frame

Each call to `render(frame)` takes:

- `clipFromModel`: 16 column-major floats for projection × view × model.
- `normalFromModel`: 9 column-major floats for the inverse-transpose model-view normal transform.
- `viewportWidth` and `viewportHeight`: drawing-buffer dimensions in physical pixels.
- `pixelRatio`: drawing-buffer pixels per CSS pixel. The line width is multiplied by this value.
- `depthTexture`: the host-owned `WebGLTexture` containing this frame's scene depth.

Draw the opaque scene and populate its depth texture first. Then bind the color target to receive
strokes and call `effect.render(frame)`. The effect does not write depth. By default it saves and
restores the WebGL state it changes, including program, vertex array, texture unit zero, viewport,
depth testing, depth writes, and blending.

The depth texture must:

- be a `TEXTURE_2D` depth texture with valid depth data;
- match the frame's drawing-buffer width and height;
- contain depth values rendered with the same projection and viewport as `clipFromModel`;
- **not** be attached to the currently bound draw framebuffer while `render()` runs.

The output color attachment must be a different target from the depth texture. The effect borrows
the texture and never resizes, deletes, or attaches it. For a depth texture that is attached to the
scene framebuffer, first switch to the output framebuffer (or the default framebuffer), then call
the effect.

## Runnable browser example

This minimal page draws a triangle's outline onto the default framebuffer. It creates a matching
depth texture cleared to the far plane; a host renderer would instead fill that texture while
drawing its opaque scene.

```html
<canvas id="view" width="640" height="480"></canvas>
<script type="module">
    import { LineArtEffect } from "@satview/line-art";

    const canvas = document.querySelector("#view");
    const gl = canvas.getContext("webgl2");
    if (!gl) throw new Error("WebGL2 is required");

    const width = canvas.width;
    const height = canvas.height;
    const depthTexture = gl.createTexture();
    if (!depthTexture) throw new Error("Could not create depth texture");
    gl.bindTexture(gl.TEXTURE_2D, depthTexture);
    gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.DEPTH_COMPONENT24,
        width,
        height,
        0,
        gl.DEPTH_COMPONENT,
        gl.UNSIGNED_INT,
        null
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const depthFramebuffer = gl.createFramebuffer();
    if (!depthFramebuffer) throw new Error("Could not create depth framebuffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER, depthFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTexture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error("Depth framebuffer is incomplete");
    }
    gl.viewport(0, 0, width, height);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const effect = new LineArtEffect(gl, [
        {
            positions: new Float32Array([-0.65, -0.55, 0, 0.65, -0.55, 0, 0, 0.65, 0]),
            indices: new Uint16Array([0, 1, 2])
        }
    ]);

    function draw() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, width, height);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const frame = {
            clipFromModel: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
            normalFromModel: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
            viewportWidth: width,
            viewportHeight: height,
            pixelRatio: 1,
            depthTexture
        };
        effect.render(frame);
        requestAnimationFrame(draw);
    }
    draw();

    // On teardown: effect.dispose(); gl.deleteTexture(depthTexture);
    // Also delete depthFramebuffer. Those resources remain host-owned.
</script>
```

## Lifecycle and errors

Create one effect for a mesh set, reuse it across frames, update style with `setOptions()`, and call
`dispose()` when that mesh set is no longer rendered. Construction validates mesh arrays and
compiles WebGL2 shaders. Invalid mesh data, unsupported context state, GPU allocation failures,
invalid frame values, and invalid options throw errors for the host to handle.
Calls after disposal throw an error. The host should recreate the effect after a WebGL context
restoration.

## Development

From the repository root:

```sh
npm run build:line-art
npm run build
npm pack --dry-run --workspace=@satview/line-art
```
