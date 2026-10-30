import {
  buildLandMeshes,
  latitudeFromMercatorY,
  mercatorY,
  parsePolygonShapefile,
  wrapLongitude,
  WORLD_MAP_MASK_SIZE,
} from './map-geometry';

export type MapViewMode = 'globe' | 'mercator';

const OCEAN_COLOR: [number, number, number, number] = [0.035, 0.13, 0.16, 1];
const LAND_COLOR: [number, number, number, number] = [0.76, 0.82, 0.74, 1];
const BORDER_COLOR: [number, number, number, number] = [0.18, 0.27, 0.25, 1];
const BACKGROUND_COLOR: [number, number, number, number] = [0.012, 0.035, 0.05, 1];
const MAX_DEVICE_PIXEL_RATIO = 2;
const MERCATOR_LIMIT = Math.PI;
const MIN_ZOOM = 0.75;
const MAX_GLOBE_ZOOM = 20;
const MAX_MAP_ZOOM = 20;

const OCEAN_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 a_position;
out vec2 v_position;

void main() {
  v_position = a_position;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;

const OCEAN_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 v_position;
uniform int u_mode;
uniform vec2 u_globeScale;
uniform vec2 u_center;
uniform sampler2D u_worldMap;
uniform vec4 u_landColor;
uniform vec4 u_oceanColor;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;
const float MERCATOR_MAX_LAT = 85.0511287798066;

void main() {
  if (u_mode != 0) {
    outColor = u_oceanColor;
    return;
  }

  vec2 worldUv;
  vec2 spherePosition = v_position / u_globeScale;
  float radiusSquared = dot(spherePosition, spherePosition);
  if (radiusSquared > 1.0) discard;
  float facing = sqrt(max(0.0, 1.0 - radiusSquared));
  float shade = 0.92 + facing * 0.08;
  vec3 viewPoint = vec3(spherePosition, facing);
  float sinLatitude = sin(u_center.y);
  float cosLatitude = cos(u_center.y);
  vec3 latitudeUnrotated = vec3(
    viewPoint.x,
    viewPoint.y * cosLatitude + viewPoint.z * sinLatitude,
    -viewPoint.y * sinLatitude + viewPoint.z * cosLatitude
  );
  float sinLongitude = sin(u_center.x);
  float cosLongitude = cos(u_center.x);
  vec3 worldPoint = vec3(
    latitudeUnrotated.x * cosLongitude + latitudeUnrotated.z * sinLongitude,
    latitudeUnrotated.y,
    -latitudeUnrotated.x * sinLongitude + latitudeUnrotated.z * cosLongitude
  );
  float longitude = atan(worldPoint.x, worldPoint.z);
  float latitude = clamp(
    asin(clamp(worldPoint.y, -1.0, 1.0)),
    radians(-MERCATOR_MAX_LAT),
    radians(MERCATOR_MAX_LAT)
  );
  float mercatorY = log(tan(PI * 0.25 + latitude * 0.5));
  worldUv = vec2((longitude + PI) / (2.0 * PI), (mercatorY + PI) / (2.0 * PI));

  vec4 worldMap = texture(u_worldMap, worldUv);
  vec3 ocean = u_oceanColor.rgb * shade;
  float landAntialias = max(fwidth(worldMap.r) * 0.5, 0.035);
  float land = smoothstep(0.5 - landAntialias, 0.5 + landAntialias, worldMap.r);
  outColor = vec4(mix(ocean, u_landColor.rgb, land), 1.0);
}`;

const LAND_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 a_geo;
uniform vec2 u_center;
uniform vec2 u_mapScale;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;
const float MERCATOR_LIMIT_LAT = 85.0511287798066;

void main() {
  float longitude = radians(a_geo.x + u_wrapOffset);
  float latitude = radians(clamp(a_geo.y, -MERCATOR_LIMIT_LAT, MERCATOR_LIMIT_LAT));
  float relativeLongitude = longitude - u_center.x;
  v_relativeLongitude = relativeLongitude;
  float mercator = log(tan(PI * 0.25 + latitude * 0.5));
  gl_Position = vec4(relativeLongitude * u_mapScale.x,
    (mercator - u_centerMercatorY) * u_mapScale.y, 0.0, 1.0);
}`;

const LAND_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in float v_relativeLongitude;
uniform vec4 u_color;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (abs(v_relativeLongitude) > PI + 0.000001) discard;
  outColor = u_color;
}`;

const BORDER_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 a_mapPosition;
uniform vec2 u_mapScale;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
out float v_relativeLongitude;

void main() {
  float relativeLongitude = a_mapPosition.x + u_wrapOffset - u_center.x;
  v_relativeLongitude = relativeLongitude;
  gl_Position = vec4(relativeLongitude * u_mapScale.x,
    (a_mapPosition.y - u_centerMercatorY) * u_mapScale.y, 0.0, 1.0);
}`;

const BORDER_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in float v_relativeLongitude;
uniform vec4 u_color;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;

void main() {
  if (abs(v_relativeLongitude) > PI + 0.000001) discard;
  outColor = u_color;
}`;

const GLOBE_BORDER_VERTEX_SHADER = `#version 300 es
precision highp float;
precision highp int;

in vec2 a_geo;
uniform vec2 u_center;
uniform vec2 u_globeScale;
out float v_frontFacing;

void main() {
  float longitude = radians(a_geo.x);
  float latitude = radians(a_geo.y);
  float cosLatitude = cos(latitude);
  vec3 worldPoint = vec3(
    cosLatitude * sin(longitude),
    sin(latitude),
    cosLatitude * cos(longitude)
  );

  float sinLongitude = sin(u_center.x);
  float cosLongitude = cos(u_center.x);
  vec3 longitudeUnrotated = vec3(
    worldPoint.x * cosLongitude - worldPoint.z * sinLongitude,
    worldPoint.y,
    worldPoint.x * sinLongitude + worldPoint.z * cosLongitude
  );
  float sinLatitude = sin(u_center.y);
  float cosCenterLatitude = cos(u_center.y);
  vec3 viewPoint = vec3(
    longitudeUnrotated.x,
    longitudeUnrotated.y * cosCenterLatitude - longitudeUnrotated.z * sinLatitude,
    longitudeUnrotated.y * sinLatitude + longitudeUnrotated.z * cosCenterLatitude
  );

  v_frontFacing = viewPoint.z;
  gl_Position = vec4(viewPoint.x * u_globeScale.x, viewPoint.y * u_globeScale.y, 0.0, 1.0);
}`;

const GLOBE_BORDER_FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

in float v_frontFacing;
uniform vec4 u_color;
out vec4 outColor;

void main() {
  if (v_frontFacing < 0.0) discard;
  outColor = u_color;
}`;

interface MeshBuffer {
  buffer: WebGLBuffer | null;
  vertexCount: number;
}

interface MeshCollection {
  mercatorLand: MeshBuffer;
  mercatorWater: MeshBuffer;
  countryBorderLines: MeshBuffer;
  countryBorderGeoLines: MeshBuffer;
}

/** Native WebGL2 renderer for the local Natural Earth land polygons. */
export class MapRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly oceanProgram: WebGLProgram;
  private readonly landProgram: WebGLProgram;
  private readonly borderProgram: WebGLProgram;
  private readonly globeBorderProgram: WebGLProgram;
  private readonly oceanBuffer: WebGLBuffer;
  private readonly worldMaskSize: number;
  private readonly resizeObserver?: ResizeObserver;
  private meshes?: MeshCollection;
  private worldMaskTexture?: WebGLTexture;
  private mode: MapViewMode = 'globe';
  private centerLongitude = 0;
  private centerLatitude = 0;
  private globeZoom = 1;
  private mapZoom = 1;
  private width = 0;
  private height = 0;
  private mapScalePixels = 0;
  private globeRadiusPixels = 0;
  private dragPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private animationFrame = 0;
  private isDestroyed = false;

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.dragPointerId !== null) return;
    this.dragPointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.classList.add('is-dragging');
    event.preventDefault();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.dragPointerId) return;
    const deltaX = event.clientX - this.lastPointerX;
    const deltaY = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.pan(deltaX, deltaY);
    event.preventDefault();
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    if (event.pointerId !== this.dragPointerId) return;
    this.dragPointerId = null;
    this.canvas.classList.remove('is-dragging');
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) return;
    event.preventDefault();
    this.zoomBy(clamp(Math.exp(-event.deltaY * 0.001), 0.5, 2), event.clientX, event.clientY);
  };

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.onError('The map renderer stopped because the WebGL2 context was lost.');
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onError: (message: string) => void,
  ) {
    const context = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: false,
      preserveDrawingBuffer: true,
      stencil: false,
    });
    if (!context) {
      throw new Error('WebGL2 is unavailable in this browser.');
    }
    this.gl = context;
    this.worldMaskSize = Math.min(
      WORLD_MAP_MASK_SIZE,
      this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number,
    );

    this.oceanProgram = createProgram(this.gl, OCEAN_VERTEX_SHADER, OCEAN_FRAGMENT_SHADER);
    this.landProgram = createProgram(this.gl, LAND_VERTEX_SHADER, LAND_FRAGMENT_SHADER);
    this.borderProgram = createProgram(this.gl, BORDER_VERTEX_SHADER, BORDER_FRAGMENT_SHADER);
    this.globeBorderProgram = createProgram(this.gl, GLOBE_BORDER_VERTEX_SHADER, GLOBE_BORDER_FRAGMENT_SHADER);
    this.oceanBuffer = this.createOceanBuffer();

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerEnd);
    this.canvas.addEventListener('pointercancel', this.onPointerEnd);
    this.canvas.addEventListener('lostpointercapture', this.onPointerEnd);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener('resize', this.resize);
    }

    this.resize();
  }

  async loadLandData(url: string): Promise<void> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Could not load the local map data (HTTP ${response.status}).`);
    }

    const polygons = parsePolygonShapefile(await response.arrayBuffer());
    const data = buildLandMeshes(polygons);
    this.meshes = {
      mercatorLand: this.createMesh(data.mercatorLand),
      mercatorWater: this.createMesh(data.mercatorWater),
      countryBorderLines: this.createMesh(data.countryBorderLines),
      countryBorderGeoLines: this.createMesh(data.countryBorderGeoLines),
    };
    this.worldMaskTexture = this.createWorldMaskTexture();
    this.invalidate();
  }

  setMode(mode: MapViewMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.invalidate();
  }

  zoomIn(): void {
    this.zoomBy(1.25);
  }

  zoomOut(): void {
    this.zoomBy(1 / 1.25);
  }

  destroy(): void {
    this.isDestroyed = true;
    cancelAnimationFrame(this.animationFrame);
    this.resizeObserver?.disconnect();
    if (!this.resizeObserver) window.removeEventListener('resize', this.resize);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerEnd);
    this.canvas.removeEventListener('pointercancel', this.onPointerEnd);
    this.canvas.removeEventListener('lostpointercapture', this.onPointerEnd);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);

    const gl = this.gl;
    gl.deleteBuffer(this.oceanBuffer);
    gl.deleteProgram(this.oceanProgram);
    gl.deleteProgram(this.landProgram);
    gl.deleteProgram(this.borderProgram);
    gl.deleteProgram(this.globeBorderProgram);
    if (this.worldMaskTexture) gl.deleteTexture(this.worldMaskTexture);
    if (this.meshes) {
      Object.values(this.meshes).forEach(({ buffer }) => {
        if (buffer) gl.deleteBuffer(buffer);
      });
    }
  }

  private readonly resize = (): void => {
    if (this.isDestroyed) return;
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_DEVICE_PIXEL_RATIO);
    const width = Math.max(1, Math.round(bounds.width * pixelRatio));
    const height = Math.max(1, Math.round(bounds.height * pixelRatio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    this.width = width;
    this.height = height;
    this.updateScales();
    this.gl.viewport(0, 0, width, height);
    this.invalidate();
  };

  private pan(deltaX: number, deltaY: number): void {
    if (this.mode === 'globe') {
      this.centerLongitude = wrapLongitude(this.centerLongitude - (deltaX * 90) / this.globeRadiusPixels);
      this.centerLatitude = clamp(this.centerLatitude + (deltaY * 90) / this.globeRadiusPixels, -85, 85);
    } else {
      const longitudeDelta = (deltaX / this.mapScalePixels) * (180 / Math.PI);
      const mercatorDelta = deltaY / this.mapScalePixels;
      const centerY = clamp(mercatorY(this.centerLatitude) + mercatorDelta, -MERCATOR_LIMIT, MERCATOR_LIMIT);
      this.centerLongitude = wrapLongitude(this.centerLongitude - longitudeDelta);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    }
    this.invalidate();
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    if (this.mode === 'globe') {
      const nextZoom = clamp(this.globeZoom * factor, MIN_ZOOM, MAX_GLOBE_ZOOM);
      if (nextZoom === this.globeZoom) return;
      this.globeZoom = nextZoom;
    } else {
      const bounds = this.canvas.getBoundingClientRect();
      const pixelRatioX = this.width / Math.max(bounds.width, 1);
      const pixelRatioY = this.height / Math.max(bounds.height, 1);
      const focusX = ((clientX ?? bounds.left + bounds.width / 2) - (bounds.left + bounds.width / 2)) * pixelRatioX;
      const focusY = ((bounds.top + bounds.height / 2) - (clientY ?? bounds.top + bounds.height / 2)) * pixelRatioY;
      const oldScale = this.mapScalePixels;
      const focusLongitude = this.centerLongitude * Math.PI / 180 + focusX / oldScale;
      const focusMercatorY = mercatorY(this.centerLatitude) + focusY / oldScale;
      const nextZoom = clamp(this.mapZoom * factor, MIN_ZOOM, MAX_MAP_ZOOM);
      if (nextZoom === this.mapZoom) return;
      this.mapZoom = nextZoom;
      this.updateScales();
      this.centerLongitude = wrapLongitude((focusLongitude - focusX / this.mapScalePixels) * 180 / Math.PI);
      const centerY = clamp(focusMercatorY - focusY / this.mapScalePixels, -MERCATOR_LIMIT, MERCATOR_LIMIT);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    }

    this.updateScales();
    this.invalidate();
  }

  private updateScales(): void {
    const size = Math.min(this.width, this.height);
    this.mapScalePixels = ((size * 0.46) / Math.PI) * this.mapZoom;
    this.globeRadiusPixels = size * 0.43 * this.globeZoom;
  }

  private createOceanBuffer(): WebGLBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) throw new Error('Could not allocate the WebGL2 ocean buffer.');
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 1, -1, -1, 1,
      -1, 1, 1, -1, 1, 1,
    ]), this.gl.STATIC_DRAW);
    return buffer;
  }

  private createMesh(data: Float32Array): MeshBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) throw new Error('Could not allocate the WebGL2 land mesh.');
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
    return { buffer, vertexCount: data.length / 2 };
  }

  private invalidate(): void {
    if (this.isDestroyed || this.animationFrame !== 0) return;
    this.animationFrame = requestAnimationFrame(() => {
      this.animationFrame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const gl = this.gl;
    gl.clearColor(...BACKGROUND_COLOR);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const isGlobe = this.mode === 'globe';
    const center = [this.centerLongitude * Math.PI / 180, this.centerLatitude * Math.PI / 180];
    const globeScale = [
      (2 * this.globeRadiusPixels) / this.width,
      (2 * this.globeRadiusPixels) / this.height,
    ];
    const mapScale = [
      (2 * this.mapScalePixels) / this.width,
      (2 * this.mapScalePixels) / this.height,
    ];

    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.oceanProgram);
    this.setUniform1i(this.oceanProgram, 'u_mode', isGlobe ? 0 : 1);
    this.setUniform2f(this.oceanProgram, 'u_globeScale', globeScale[0], globeScale[1]);
    this.setUniform2f(this.oceanProgram, 'u_center', center[0], center[1]);
    this.setUniform4f(this.oceanProgram, 'u_landColor', LAND_COLOR);
    this.setUniform4f(this.oceanProgram, 'u_oceanColor', OCEAN_COLOR);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.worldMaskTexture ?? null);
    this.setUniform1i(this.oceanProgram, 'u_worldMap', 0);
    this.bindMesh(this.oceanProgram, this.oceanBuffer, 6, 'a_position', 2);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    if (!this.meshes) return;
    if (isGlobe) {
      this.drawGlobeBorders(center, globeScale);
      return;
    }

    gl.useProgram(this.landProgram);
    this.setUniform2f(this.landProgram, 'u_center', center[0], center[1]);
    this.setUniform2f(this.landProgram, 'u_mapScale', mapScale[0], mapScale[1]);
    this.setUniform1f(this.landProgram, 'u_centerMercatorY', mercatorY(this.centerLatitude));
    this.setUniform4f(this.landProgram, 'u_color', LAND_COLOR);
    this.drawMapCopies(this.meshes.mercatorLand);

    if (this.meshes.mercatorWater.vertexCount > 0) {
      this.setUniform4f(this.landProgram, 'u_color', OCEAN_COLOR);
      this.drawMapCopies(this.meshes.mercatorWater);
    }

    gl.useProgram(this.borderProgram);
    this.setUniform2f(this.borderProgram, 'u_center', center[0], center[1]);
    this.setUniform2f(this.borderProgram, 'u_mapScale', mapScale[0], mapScale[1]);
    this.setUniform1f(this.borderProgram, 'u_centerMercatorY', mercatorY(this.centerLatitude));
    this.setUniform4f(this.borderProgram, 'u_color', BORDER_COLOR);
    gl.lineWidth(1);
    for (const offset of [-2 * Math.PI, 0, 2 * Math.PI]) {
      this.setUniform1f(this.borderProgram, 'u_wrapOffset', offset);
      this.drawLines(this.borderProgram, this.meshes.countryBorderLines, 'a_mapPosition');
    }
  }

  private drawGlobeBorders(center: number[], globeScale: number[]): void {
    const gl = this.gl;
    gl.useProgram(this.globeBorderProgram);
    this.setUniform2f(this.globeBorderProgram, 'u_center', center[0], center[1]);
    this.setUniform2f(this.globeBorderProgram, 'u_globeScale', globeScale[0], globeScale[1]);
    this.setUniform4f(this.globeBorderProgram, 'u_color', BORDER_COLOR);
    gl.lineWidth(1);
    this.drawLines(this.globeBorderProgram, this.meshes!.countryBorderGeoLines, 'a_geo');
  }

  private drawMapCopies(mesh: MeshBuffer): void {
    for (const offset of [-360, 0, 360]) {
      this.setUniform1f(this.landProgram, 'u_wrapOffset', offset);
      this.drawMesh(this.landProgram, mesh);
    }
  }

  private createWorldMaskTexture(): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error('Could not allocate the WebGL2 globe mask.');

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.R8,
      this.worldMaskSize,
      this.worldMaskSize,
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      null,
    );

    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) {
      gl.deleteTexture(texture);
      throw new Error('Could not allocate a framebuffer for the globe mask.');
    }

    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Could not initialize the WebGL2 globe mask.');
      }

      gl.viewport(0, 0, this.worldMaskSize, this.worldMaskSize);
      gl.disable(gl.DEPTH_TEST);
      gl.colorMask(true, true, true, true);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.landProgram);
      this.setUniform2f(this.landProgram, 'u_center', 0, 0);
      this.setUniform2f(this.landProgram, 'u_mapScale', 1 / Math.PI, 1 / Math.PI);
      this.setUniform1f(this.landProgram, 'u_centerMercatorY', 0);
      this.setUniform1f(this.landProgram, 'u_wrapOffset', 0);
      gl.colorMask(true, false, false, false);
      this.setUniform4f(this.landProgram, 'u_color', [1, 0, 0, 1]);
      this.drawMesh(this.landProgram, this.meshes!.mercatorLand);
      this.setUniform4f(this.landProgram, 'u_color', [0, 0, 0, 1]);
      this.drawMesh(this.landProgram, this.meshes!.mercatorWater);
    } catch (error) {
      gl.deleteTexture(texture);
      throw error;
    } finally {
      gl.colorMask(true, true, true, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(framebuffer);
      gl.viewport(0, 0, this.width, this.height);
    }

    return texture;
  }

  private drawMesh(program: WebGLProgram, mesh: MeshBuffer, attribute = 'a_geo'): void {
    if (!mesh.buffer || mesh.vertexCount === 0) return;
    this.bindMesh(program, mesh.buffer, mesh.vertexCount, attribute, 2);
    this.gl.drawArrays(this.gl.TRIANGLES, 0, mesh.vertexCount);
  }

  private drawLines(program: WebGLProgram, mesh: MeshBuffer, attribute: string): void {
    if (!mesh.buffer || mesh.vertexCount === 0) return;
    this.bindMesh(program, mesh.buffer, mesh.vertexCount, attribute, 2);
    this.gl.drawArrays(this.gl.LINES, 0, mesh.vertexCount);
  }

  private bindMesh(program: WebGLProgram, buffer: WebGLBuffer, count: number, attribute: string, size: number): void {
    const location = this.gl.getAttribLocation(program, attribute);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.enableVertexAttribArray(location);
    this.gl.vertexAttribPointer(location, size, this.gl.FLOAT, false, 0, 0);
  }

  private setUniform1i(program: WebGLProgram, name: string, value: number): void {
    const location = this.gl.getUniformLocation(program, name);
    this.gl.uniform1i(location, value);
  }

  private setUniform1f(program: WebGLProgram, name: string, value: number): void {
    const location = this.gl.getUniformLocation(program, name);
    this.gl.uniform1f(location, value);
  }

  private setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
    const location = this.gl.getUniformLocation(program, name);
    this.gl.uniform2f(location, x, y);
  }

  private setUniform4f(program: WebGLProgram, name: string, value: [number, number, number, number]): void {
    const location = this.gl.getUniformLocation(program, name);
    this.gl.uniform4f(location, value[0], value[1], value[2], value[3]);
  }
}

function createProgram(gl: WebGL2RenderingContext, vertexSource: string, fragmentSource: string): WebGLProgram {
  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!program) throw new Error('Could not create a WebGL2 shader program.');
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  gl.deleteShader(vertexShader);
  gl.deleteShader(fragmentShader);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) ?? 'Unknown shader link error.';
    gl.deleteProgram(program);
    throw new Error(`Could not link the WebGL2 shader program: ${message}`);
  }
  return program;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Could not create a WebGL2 shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? 'Unknown shader compile error.';
    gl.deleteShader(shader);
    throw new Error(`Could not compile a WebGL2 shader: ${message}`);
  }
  return shader;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
