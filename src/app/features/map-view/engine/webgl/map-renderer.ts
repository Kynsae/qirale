import type { FillDrawCommand } from '../../models/map-geometry';
import type { MapAssets } from '../../models/map-assets';
import type { MapViewMode } from '../../models/map-view-mode';
import {
  SATELLITE_ORBIT_POSITION_STRIDE,
  SATELLITE_POSITION_STRIDE,
  type SatelliteOrbit,
  type SatellitePositionSnapshot,
} from '../../models/satellite-position';
import { MapInputController } from '../input/map-input-controller';
import { latitudeFromMercatorY, mercatorY, wrapLongitude } from '../geometry/projection';
import { createShaderProgram } from './shader-program';

export type { MapViewMode } from '../../models/map-view-mode';

// Land fill color as normalized red, green, blue, and alpha channels.
const LAND_COLOR: [number, number, number, number] = [0.15, 0.15, 0.15, 1];
// Country border color as normalized red, green, blue, and alpha channels.
const BORDER_COLOR: [number, number, number, number] = [0.3, 0.3, 0.3, 1];
// Canvas clear color as normalized red, green, blue, and alpha channels.
const BACKGROUND_COLOR: [number, number, number, number] = [0.0, 0.0, 0.0, 1];
// Maximum backing-store pixels per CSS pixel on either canvas axis.
const MAX_DEVICE_PIXEL_RATIO = 2;
const DEFAULT_SUN_DIRECTION = new Float32Array([0, 0, 1]);
// Mercator map extent in projected coordinates; its vertical bounds are −π through π.
const MERCATOR_LIMIT = Math.PI;
// Lowest allowed globe scale multiplier relative to the globe's base radius.
const MIN_GLOBE_ZOOM = 0.05;
// Lowest allowed map scale multiplier; 1 keeps the projected world at screen width.
const MIN_MAP_ZOOM = 1;
// Highest allowed globe scale multiplier relative to the globe's base radius.
const MAX_GLOBE_ZOOM = 10;
// Highest allowed map scale multiplier relative to the width-fit scale.
const MAX_MAP_ZOOM = 10;
// Exponential easing time constant for wheel and button zoom transitions.
const ZOOM_SMOOTHING_TIME_MS = 140;
// Stop animating once the remaining zoom difference is visually negligible.
const ZOOM_SETTLE_THRESHOLD = 0.001;

const ACTIVE_SATELLITE_POINT_SIZE_CSS_PIXELS = 9;
const SELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS = 2.5;
const UNSELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS = 2;
const UNSELECTED_SATELLITE_OPACITY = 0.55;
const SELECTED_SATELLITE_OPACITY = 0.85;
const HOVERED_SATELLITE_OPACITY = 1;
const SATELLITE_APPEARANCE_SMOOTHING_MS = 200;

const SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS = 10;
const SATELLITE_HOVER_RING_GAP_CSS_PIXELS = 4;
const SATELLITE_HOVER_RING_WIDTH_CSS_PIXELS = 2;
const SATELLITE_HOVER_DELAY_MS = 30;

const SATELLITE_RENDER_STRIDE = SATELLITE_POSITION_STRIDE + 3;
const SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS = 3;
const SELECTED_ORBIT_REVEAL_DURATION_MS = 400;
const SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS = 2400;
const SELECTED_ORBIT_HIGHLIGHT_PAUSE_MS = 1200;
const SELECTED_ORBIT_HIGHLIGHT_FADE_MS = 400;
const SELECTED_ORBIT_HIGHLIGHT_HIDDEN_BEFORE_END_MS = 100;
const ORBIT_SEGMENT_VERTEX_STRIDE = 13;
const ORBIT_QUAD_CORNERS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [0, 1],
  [1, -1],
  [1, -1],
  [0, 1],
  [1, 1],
];
const MIN_ZOOMED_OUT_DRAG_SENSITIVITY = 0.5;
const GLOBE_ZOOM_ROTATION_SENSITIVITY = 0.75;
const GLOBE_ZOOM_POLE_STABILITY = 0.1;
const GLOBE_ORIENTATION_ERROR_TOLERANCE = 1e-6;
const GLOBE_POLE_SETTLE_THRESHOLD = (0.25 * Math.PI) / 180;
const PAN_SENSITIVITY = 0.65;

const SCENE_BLIT_VERTEX_SHADER = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_position;
out vec2 v_textureCoordinate;

void main() {
  v_textureCoordinate = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}`;
const SCENE_BLIT_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec2 v_textureCoordinate;
uniform sampler2D u_sceneTexture;
out vec4 outColor;

void main() {
  outColor = texture(u_sceneTexture, v_textureCoordinate);
}`;

interface MeshBuffer {
  buffer: WebGLBuffer | null;
  vertexCount: number;
  componentCount: number;
  componentType: number;
  normalized: boolean;
}

interface MeshCollection {
  globeSurface: MeshBuffer;
  globeFillCommands: FillDrawCommand[];
  mercatorSurface: MeshBuffer;
  mercatorFillCommands: FillDrawCommand[];
  countryBorderLines: MeshBuffer;
  countryBorderGeoLines: MeshBuffer;
}

interface OrbitMesh {
  buffer: WebGLBuffer;
  vertexArray: WebGLVertexArrayObject;
  vertexCount: number;
  progressStep: number;
  catalogIndex: number;
}

/** Native WebGL2 renderer for the local Natural Earth land polygons. */
export class MapRenderer {
  private readonly gl: WebGL2RenderingContext;
  private landProgram!: WebGLProgram;
  private borderProgram!: WebGLProgram;
  private globeGeometryProgram!: WebGLProgram;
  private atmosphereProgram!: WebGLProgram;
  private satelliteProgram!: WebGLProgram;
  private orbitProgram!: WebGLProgram;
  private readonly sceneBlitProgram: WebGLProgram;
  private readonly screenQuadBuffer: WebGLBuffer;
  private readonly satelliteVertexArray: WebGLVertexArrayObject;
  private readonly satellitePositionBuffer: WebGLBuffer;
  private readonly sceneFramebuffer: WebGLFramebuffer;
  private readonly sceneTexture: WebGLTexture;
  private readonly resizeObserver?: ResizeObserver;
  private readonly inputController: MapInputController;
  private readonly uniformLocations = new WeakMap<
    WebGLProgram,
    Map<string, WebGLUniformLocation | null>
  >();
  private readonly attributeLocations = new WeakMap<WebGLProgram, Map<string, number>>();
  private meshBinding?: {
    buffer: WebGLBuffer;
    location: number;
    size: number;
    type: number;
    normalized: boolean;
  };
  private meshes?: MeshCollection;
  private selectedOrbit?: OrbitMesh;
  private selectedOrbitRevealStartedAt = 0;
  private sceneWidth = 0;
  private sceneHeight = 0;
  private baseSceneDirty = true;
  private mode: MapViewMode = 'globe';
  private dayNightEnabled = false;
  private sunDirection: Float32Array = DEFAULT_SUN_DIRECTION;
  private centerLongitude = 0;
  private centerLatitude = 0;
  private zoom = 1;
  private targetZoom: number | null = null;
  private zoomAnchorX?: number;
  private zoomAnchorY?: number;
  private zoomUsesGlobeAnchor = false;
  private zoomLastTime = 0;
  private readonly reducedMotionQuery: MediaQueryList;
  private width = 0;
  private height = 0;
  private pixelRatio = 1;
  private mapScalePixels = 0;
  private globeRadiusPixels = 0;
  private satelliteCount = 0;
  private satellitePositions = new Float32Array(0);
  private satelliteSearchResultMask: Uint8Array<ArrayBufferLike> = new Uint8Array(0);
  private satelliteCatalogIndices: Uint32Array<ArrayBufferLike> = new Uint32Array(0);
  private activeSatelliteCatalogIndex: number | null = null;
  private lastSatelliteAppearanceFrameTime = 0;
  private hoveredSatelliteIndex = -1;
  private hoverCandidateIndex = -1;
  private hoverCandidateStartedAt = 0;
  private pointerClientX: number | null = null;
  private pointerClientY: number | null = null;
  private satelliteBufferCapacityBytes = 0;
  private satelliteSampleTime = 0;
  private satelliteSampleDurationMs = 1000;
  private animationFrame = 0;
  private readonly sunRefreshTimer: number;
  private isDestroyed = false;

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.onError('The map renderer stopped because the WebGL2 context was lost.');
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onError: (message: string) => void,
    private readonly onSatelliteClick: (catalogIndex: number | null) => void,
  ) {
    const context = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
    });
    if (!context) {
      throw new Error('WebGL2 is unavailable in this browser.');
    }
    this.gl = context;
    this.reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.gl.clearColor(...BACKGROUND_COLOR);
    this.gl.disable(this.gl.DEPTH_TEST);

    this.screenQuadBuffer = this.createScreenQuadBuffer();
    this.sceneBlitProgram = createShaderProgram(
      this.gl,
      SCENE_BLIT_VERTEX_SHADER,
      SCENE_BLIT_FRAGMENT_SHADER,
    );
    const sceneResources = this.createSceneFramebuffer();
    this.sceneFramebuffer = sceneResources.framebuffer;
    this.sceneTexture = sceneResources.texture;
    const satelliteResources = this.createSatelliteResources();
    this.satelliteVertexArray = satelliteResources.vertexArray;
    this.satellitePositionBuffer = satelliteResources.positionBuffer;
    this.inputController = new MapInputController(
      this.canvas,
      (deltaX, deltaY) => this.pan(deltaX, deltaY),
      (factor, clientX, clientY) => this.zoomBy(factor, clientX, clientY),
      (clientX, clientY) => this.setPointerPosition(clientX, clientY),
      () => this.clearPointerPosition(),
      (clientX, clientY) => this.handleSatelliteClick(clientX, clientY),
    );
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener('resize', this.resize);
    }

    this.resize();
    this.sunRefreshTimer = window.setInterval(() => {
      if (this.mode === 'globe' && this.dayNightEnabled) {
        this.sunDirection = calculateSunDirection(new Date());
        this.invalidate();
      }
    }, 1000);
  }

  loadAssets({ landMeshes, shaders }: MapAssets): void {
    if (this.isDestroyed) return;
    this.landProgram = createShaderProgram(this.gl, shaders.landVertex, shaders.landFragment);
    this.borderProgram = createShaderProgram(this.gl, shaders.borderVertex, shaders.borderFragment);
    this.globeGeometryProgram = createShaderProgram(
      this.gl,
      shaders.globeVertex,
      shaders.globeFragment,
    );
    this.atmosphereProgram = createShaderProgram(
      this.gl,
      shaders.atmosphereVertex,
      shaders.atmosphereFragment,
    );
    this.satelliteProgram = createShaderProgram(
      this.gl,
      shaders.satelliteVertex,
      shaders.satelliteFragment,
    );
    this.orbitProgram = createShaderProgram(this.gl, shaders.orbitVertex, shaders.orbitFragment);
    this.meshes = {
      globeSurface: this.createMesh(landMeshes.globeSurface, 3, true),
      globeFillCommands: landMeshes.globeFillCommands,
      mercatorSurface: this.createMesh(landMeshes.mercatorSurface),
      mercatorFillCommands: landMeshes.mercatorFillCommands,
      countryBorderLines: this.createMesh(landMeshes.countryBorderLines),
      countryBorderGeoLines: this.createMesh(landMeshes.countryBorderGeoLines, 3, true),
    };
    this.invalidate();
  }

  setSatellitePositions(snapshot: SatellitePositionSnapshot | null): void {
    if (this.isDestroyed) return;

    if (!snapshot || snapshot.positions.length === 0) {
      this.satelliteCount = 0;
      this.satellitePositions = new Float32Array(0);
      this.satelliteSearchResultMask = new Uint8Array(0);
      this.satelliteCatalogIndices = new Uint32Array(0);
      this.resetSatelliteHover();
      this.invalidateMarkers();
      return;
    }

    if (snapshot.positions.length % SATELLITE_POSITION_STRIDE !== 0) {
      console.error('Received an invalid satellite position buffer.');
      return;
    }

    const snapshotSatelliteCount = snapshot.positions.length / SATELLITE_POSITION_STRIDE;
    if (snapshot.searchResultMask && snapshot.searchResultMask.length !== snapshotSatelliteCount) {
      console.error('Received an invalid satellite search-result mask.');
      return;
    }
    if (snapshot.catalogIndices && snapshot.catalogIndices.length !== snapshotSatelliteCount) {
      console.error('Received an invalid satellite catalog-index buffer.');
      return;
    }

    const previousAppearanceByCatalogIndex = new Map<
      number,
      { opacity: number; pointSize: number }
    >();
    for (let index = 0; index < this.satelliteCount; index += 1) {
      const previousRenderOffset = index * SATELLITE_RENDER_STRIDE;
      previousAppearanceByCatalogIndex.set(this.satelliteCatalogIndices[index], {
        opacity: this.satellitePositions[previousRenderOffset + SATELLITE_POSITION_STRIDE + 1],
        pointSize: this.satellitePositions[previousRenderOffset + SATELLITE_POSITION_STRIDE + 2],
      });
    }

    const renderPositions = new Float32Array(snapshotSatelliteCount * SATELLITE_RENDER_STRIDE);
    for (let satellite = 0; satellite < snapshotSatelliteCount; satellite += 1) {
      const sourceOffset = satellite * SATELLITE_POSITION_STRIDE;
      const renderOffset = satellite * SATELLITE_RENDER_STRIDE;
      const catalogIndex = snapshot.catalogIndices?.[satellite] ?? satellite;
      const isActive = this.activeSatelliteCatalogIndex === catalogIndex;
      const isSelected =
        this.activeSatelliteCatalogIndex === null
          ? (snapshot.searchResultMask?.[satellite] ?? 0)
          : isActive
            ? 1
            : 0;
      const previousAppearance = previousAppearanceByCatalogIndex.get(catalogIndex);
      const targetPointSize = this.getSatellitePointSize(isActive, isSelected > 0.5);
      renderPositions.set(
        snapshot.positions.subarray(sourceOffset, sourceOffset + SATELLITE_POSITION_STRIDE),
        renderOffset,
      );
      renderPositions[renderOffset + SATELLITE_POSITION_STRIDE] = isSelected;
      renderPositions[renderOffset + SATELLITE_POSITION_STRIDE + 1] =
        previousAppearance?.opacity ??
        (isSelected ? SELECTED_SATELLITE_OPACITY : UNSELECTED_SATELLITE_OPACITY);
      renderPositions[renderOffset + SATELLITE_POSITION_STRIDE + 2] =
        previousAppearance?.pointSize ?? targetPointSize;
    }

    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
    if (renderPositions.byteLength > this.satelliteBufferCapacityBytes) {
      this.satelliteBufferCapacityBytes = renderPositions.byteLength;
      this.gl.bufferData(
        this.gl.ARRAY_BUFFER,
        this.satelliteBufferCapacityBytes,
        this.gl.DYNAMIC_DRAW,
      );
    }
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, renderPositions);
    this.satelliteCount = snapshotSatelliteCount;
    this.satellitePositions = renderPositions;
    this.satelliteSearchResultMask =
      snapshot.searchResultMask ?? new Uint8Array(snapshotSatelliteCount);
    this.satelliteCatalogIndices =
      snapshot.catalogIndices ??
      Uint32Array.from({ length: snapshotSatelliteCount }, (_, index) => index);
    this.satelliteSampleTime = snapshot.sampleTime;
    this.satelliteSampleDurationMs = snapshot.sampleDurationMs;
    this.invalidateMarkers();
  }

  setActiveSatelliteCatalogIndex(catalogIndex: number | null): void {
    if (this.activeSatelliteCatalogIndex === catalogIndex) return;
    this.activeSatelliteCatalogIndex = catalogIndex;

    let selectionChanged = false;
    for (let index = 0; index < this.satelliteCount; index += 1) {
      const renderOffset = index * SATELLITE_RENDER_STRIDE;
      const isActive =
        catalogIndex !== null && this.satelliteCatalogIndices[index] === catalogIndex;
      const isSelected =
        catalogIndex === null ? (this.satelliteSearchResultMask[index] ?? 0) : isActive ? 1 : 0;
      const selectedFlagOffset = renderOffset + SATELLITE_POSITION_STRIDE;
      if (this.satellitePositions[selectedFlagOffset] === isSelected) continue;
      this.satellitePositions[selectedFlagOffset] = isSelected;
      selectionChanged = true;
    }

    if (selectionChanged) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
      this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satellitePositions);
    }
    this.invalidateMarkers();
  }

  setSelectedOrbit(orbit: SatelliteOrbit | null): void {
    const isSameSatellite =
      orbit !== null && this.selectedOrbit?.catalogIndex === orbit.catalogIndex;
    if (this.selectedOrbit) {
      this.gl.deleteVertexArray(this.selectedOrbit.vertexArray);
      this.gl.deleteBuffer(this.selectedOrbit.buffer);
    }
    this.selectedOrbit = undefined;
    if (!isSameSatellite) this.selectedOrbitRevealStartedAt = 0;

    if (
      orbit &&
      orbit.positions.length >= 3 * SATELLITE_ORBIT_POSITION_STRIDE &&
      orbit.positions.length % SATELLITE_ORBIT_POSITION_STRIDE === 0
    ) {
      const buffer = this.gl.createBuffer();
      const vertexArray = this.gl.createVertexArray();
      if (!buffer || !vertexArray) {
        if (buffer) this.gl.deleteBuffer(buffer);
        if (vertexArray) this.gl.deleteVertexArray(vertexArray);
        throw new Error('Could not allocate the selected satellite orbit mesh.');
      }

      const program = this.orbitProgram;
      if (!program) {
        this.gl.deleteVertexArray(vertexArray);
        this.gl.deleteBuffer(buffer);
        throw new Error('The selected satellite orbit program is unavailable.');
      }

      const gl = this.gl;
      const segmentVertices = createOrbitSegmentVertices(orbit.positions);
      gl.bindVertexArray(vertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, segmentVertices, gl.STATIC_DRAW);
      const stride = ORBIT_SEGMENT_VERTEX_STRIDE * Float32Array.BYTES_PER_ELEMENT;
      const orbitAttributes: Array<{ name: string; size: number; offset: number }> = [
        { name: 'a_startGlobe', size: 3, offset: 0 },
        { name: 'a_startMap', size: 2, offset: 3 * Float32Array.BYTES_PER_ELEMENT },
        { name: 'a_endGlobe', size: 3, offset: 5 * Float32Array.BYTES_PER_ELEMENT },
        { name: 'a_endMap', size: 2, offset: 8 * Float32Array.BYTES_PER_ELEMENT },
        { name: 'a_endpoint', size: 1, offset: 10 * Float32Array.BYTES_PER_ELEMENT },
        { name: 'a_side', size: 1, offset: 11 * Float32Array.BYTES_PER_ELEMENT },
        { name: 'a_pathProgress', size: 1, offset: 12 * Float32Array.BYTES_PER_ELEMENT },
      ];
      for (const { name, size, offset } of orbitAttributes) {
        const location = this.getAttributeLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
      }
      gl.bindVertexArray(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      this.selectedOrbit = {
        buffer,
        vertexArray,
        vertexCount: segmentVertices.length / ORBIT_SEGMENT_VERTEX_STRIDE,
        progressStep: 1 / (orbit.positions.length / SATELLITE_ORBIT_POSITION_STRIDE - 1),
        catalogIndex: orbit.catalogIndex,
      };
      if (!isSameSatellite) this.selectedOrbitRevealStartedAt = performance.now();
    }

    this.invalidateMarkers();
  }

  setMode(mode: MapViewMode): void {
    if (this.mode === mode) return;
    this.inputController.stopInertia();
    this.targetZoom = null;
    this.zoomLastTime = 0;
    this.mode = mode;
    this.zoom = clamp(
      this.zoom,
      mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM,
      mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM,
    );
    this.updateScales();
    if (mode === 'mercator') this.constrainMercatorCenter();
    this.invalidate();
  }

  setDayNightEnabled(enabled: boolean): void {
    if (this.dayNightEnabled === enabled) return;
    this.dayNightEnabled = enabled;
    if (enabled) this.sunDirection = calculateSunDirection(new Date());
    this.invalidate();
  }

  zoomIn(): void {
    this.inputController.stopInertia();
    this.zoomBy(1.25);
  }

  zoomOut(): void {
    this.inputController.stopInertia();
    this.zoomBy(1 / 1.25);
  }

  destroy(): void {
    this.isDestroyed = true;
    cancelAnimationFrame(this.animationFrame);
    this.targetZoom = null;
    window.clearInterval(this.sunRefreshTimer);
    this.inputController.destroy();
    this.resizeObserver?.disconnect();
    if (!this.resizeObserver) window.removeEventListener('resize', this.resize);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);

    const gl = this.gl;
    gl.deleteBuffer(this.screenQuadBuffer);
    if (this.landProgram) gl.deleteProgram(this.landProgram);
    if (this.borderProgram) gl.deleteProgram(this.borderProgram);
    if (this.globeGeometryProgram) gl.deleteProgram(this.globeGeometryProgram);
    if (this.atmosphereProgram) gl.deleteProgram(this.atmosphereProgram);
    if (this.satelliteProgram) gl.deleteProgram(this.satelliteProgram);
    if (this.orbitProgram) gl.deleteProgram(this.orbitProgram);
    gl.deleteProgram(this.sceneBlitProgram);
    gl.deleteVertexArray(this.satelliteVertexArray);
    gl.deleteBuffer(this.satellitePositionBuffer);
    gl.deleteFramebuffer(this.sceneFramebuffer);
    gl.deleteTexture(this.sceneTexture);
    if (this.selectedOrbit) {
      gl.deleteVertexArray(this.selectedOrbit.vertexArray);
      gl.deleteBuffer(this.selectedOrbit.buffer);
    }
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
    this.pixelRatio = pixelRatio;
    this.zoom = clamp(
      this.zoom,
      this.mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM,
      this.mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM,
    );
    if (this.targetZoom !== null) {
      this.targetZoom = clamp(
        this.targetZoom,
        this.mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM,
        this.mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM,
      );
    }
    this.updateScales();
    if (this.mode === 'mercator') this.constrainMercatorCenter();
    this.gl.viewport(0, 0, width, height);
    this.resizeSceneFramebuffer(width, height);
    this.invalidate();
  };

  private pan(deltaX: number, deltaY: number): void {
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const pixelDeltaX = deltaX * pixelRatioX * PAN_SENSITIVITY;
    const pixelDeltaY = deltaY * pixelRatioY * PAN_SENSITIVITY;

    if (this.mode === 'globe') {
      const zoomedOutDragScale = Math.min(1, this.zoom * globeMovementSensitivity(this.zoom));
      this.centerLongitude = wrapLongitude(
        this.centerLongitude - ((pixelDeltaX * 90) / this.globeRadiusPixels) * zoomedOutDragScale,
      );
      this.centerLatitude = clamp(
        this.centerLatitude + ((pixelDeltaY * 90) / this.globeRadiusPixels) * zoomedOutDragScale,
        -85,
        85,
      );
    } else {
      const longitudeDelta = (pixelDeltaX / this.mapScalePixels) * (180 / Math.PI);
      const mercatorDelta = pixelDeltaY / this.mapScalePixels;
      const centerY = this.clampMercatorCenterY(mercatorY(this.centerLatitude) + mercatorDelta);
      this.centerLongitude = wrapLongitude(this.centerLongitude - longitudeDelta);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    }
    this.invalidate();
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const minZoom = this.mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM;
    const maxZoom = this.mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM;
    const currentTarget = this.targetZoom ?? this.zoom;
    const nextZoom = clamp(currentTarget * factor, minZoom, maxZoom);
    if (nextZoom === currentTarget) return;

    this.zoomAnchorX = clientX;
    this.zoomAnchorY = clientY;
    this.zoomUsesGlobeAnchor =
      this.mode === 'globe' &&
      clientX !== undefined &&
      clientY !== undefined &&
      this.isPointerOverGlobe(clientX, clientY);

    if (this.reducedMotionQuery.matches) {
      this.targetZoom = null;
      this.zoomLastTime = 0;
      this.applyZoom(nextZoom, clientX, clientY);
      this.invalidate();
      return;
    }

    this.targetZoom = nextZoom;
    this.zoomLastTime = 0;
    this.invalidate();
  }

  private advanceZoom(time: number): void {
    const targetZoom = this.targetZoom;
    if (targetZoom === null) return;

    const elapsed =
      this.zoomLastTime === 0 ? 16.67 : Math.max(0, Math.min(64, time - this.zoomLastTime));
    this.zoomLastTime = time;
    const progress = 1 - Math.exp(-elapsed / ZOOM_SMOOTHING_TIME_MS);
    const currentLogZoom = Math.log(this.zoom);
    const targetLogZoom = Math.log(targetZoom);
    const nextZoom = Math.exp(currentLogZoom + (targetLogZoom - currentLogZoom) * progress);

    if (Math.abs(targetLogZoom - Math.log(nextZoom)) <= ZOOM_SETTLE_THRESHOLD) {
      this.targetZoom = null;
      this.zoomLastTime = 0;
      this.applyZoom(targetZoom, this.zoomAnchorX, this.zoomAnchorY);
      return;
    }

    this.applyZoom(nextZoom, this.zoomAnchorX, this.zoomAnchorY);
  }

  private applyZoom(nextZoom: number, clientX?: number, clientY?: number): void {
    if (nextZoom === this.zoom) return;
    const oldMapScale = this.mapScalePixels;
    const oldGlobeRadius = this.globeRadiusPixels;
    this.zoom = nextZoom;
    this.updateScales();

    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const focusX =
      ((clientX ?? bounds.left + bounds.width / 2) - (bounds.left + bounds.width / 2)) *
      pixelRatioX;
    const focusY =
      (bounds.top + bounds.height / 2 - (clientY ?? bounds.top + bounds.height / 2)) * pixelRatioY;

    if (this.mode === 'mercator') {
      const focusLongitude = (this.centerLongitude * Math.PI) / 180 + focusX / oldMapScale;
      const focusMercatorY = mercatorY(this.centerLatitude) + focusY / oldMapScale;
      this.centerLongitude = wrapLongitude(
        ((focusLongitude - focusX / this.mapScalePixels) * 180) / Math.PI,
      );
      const centerY = this.clampMercatorCenterY(focusMercatorY - focusY / this.mapScalePixels);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    } else if (this.zoomUsesGlobeAnchor) {
      const oldFocusX = focusX / oldGlobeRadius;
      const oldFocusY = focusY / oldGlobeRadius;
      const surfacePoint = inverseRotateGlobePoint(
        projectGlobeZoomAnchor(oldFocusX, oldFocusY),
        (this.centerLongitude * Math.PI) / 180,
        (this.centerLatitude * Math.PI) / 180,
      );
      const targetPoint = projectGlobeZoomAnchor(
        focusX / this.globeRadiusPixels,
        focusY / this.globeRadiusPixels,
      );
      const currentLongitude = (this.centerLongitude * Math.PI) / 180;
      const currentLatitude = (this.centerLatitude * Math.PI) / 180;
      const orientation = findGlobeOrientationForPoint(
        surfacePoint,
        targetPoint,
        currentLongitude,
        currentLatitude,
      );
      const movementSensitivity =
        globeMovementSensitivity(this.zoom) * GLOBE_ZOOM_ROTATION_SENSITIVITY;
      this.centerLongitude = wrapLongitude(
        ((currentLongitude +
          normalizeRadians(orientation.longitude - currentLongitude) * movementSensitivity) *
          180) /
          Math.PI,
      );
      const nextLatitude =
        currentLatitude + (orientation.latitude - currentLatitude) * movementSensitivity;
      const latitudeLimit = (85 * Math.PI) / 180;
      const orientationIsAtPole = Math.abs(Math.abs(orientation.latitude) - latitudeLimit) <= 1e-8;
      const settledLatitude =
        orientationIsAtPole &&
        Math.abs(orientation.latitude - nextLatitude) < GLOBE_POLE_SETTLE_THRESHOLD
          ? orientation.latitude
          : nextLatitude;
      this.centerLatitude = clamp((settledLatitude * 180) / Math.PI, -85, 85);
    }
  }

  private isPointerOverGlobe(clientX: number, clientY: number): boolean {
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const offsetX = (clientX - (bounds.left + bounds.width / 2)) * pixelRatioX;
    const offsetY = (bounds.top + bounds.height / 2 - clientY) * pixelRatioY;
    return offsetX ** 2 + offsetY ** 2 <= this.globeRadiusPixels ** 2;
  }

  private updateScales(): void {
    const size = Math.min(this.width, this.height);
    this.mapScalePixels = (this.width / (2 * Math.PI)) * this.zoom;
    this.globeRadiusPixels = size * 0.43 * this.zoom;
  }

  private constrainMercatorCenter(): void {
    this.centerLatitude = latitudeFromMercatorY(
      this.clampMercatorCenterY(mercatorY(this.centerLatitude)),
    );
  }

  private clampMercatorCenterY(centerY: number): number {
    const visibleHalfHeight = this.height / (2 * this.mapScalePixels);
    const maxCenterY = Math.max(0, MERCATOR_LIMIT - visibleHalfHeight);
    return clamp(centerY, -maxCenterY, maxCenterY);
  }

  private createScreenQuadBuffer(): WebGLBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) throw new Error('Could not allocate the WebGL2 screen quad buffer.');
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.bufferData(
      this.gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      this.gl.STATIC_DRAW,
    );
    return buffer;
  }

  private createSceneFramebuffer(): {
    framebuffer: WebGLFramebuffer;
    texture: WebGLTexture;
  } {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    const texture = gl.createTexture();
    if (!framebuffer || !texture) {
      throw new Error('Could not allocate the WebGL2 map scene cache.');
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    return { framebuffer, texture };
  }

  private resizeSceneFramebuffer(width: number, height: number): void {
    if (this.sceneWidth === width && this.sceneHeight === height) return;

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFramebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.sceneTexture,
      0,
    );
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Could not resize the WebGL2 map scene cache (status ${status}).`);
    }

    this.sceneWidth = width;
    this.sceneHeight = height;
    this.baseSceneDirty = true;
  }

  private createMesh(
    data: Float32Array | Int16Array,
    componentCount = 2,
    normalized = false,
  ): MeshBuffer {
    const buffer = this.gl.createBuffer();
    if (!buffer) throw new Error('Could not allocate the WebGL2 land mesh.');
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.STATIC_DRAW);
    return {
      buffer,
      vertexCount: data.length / componentCount,
      componentCount,
      componentType: data instanceof Int16Array ? this.gl.SHORT : this.gl.FLOAT,
      normalized,
    };
  }

  private invalidate(): void {
    this.baseSceneDirty = true;
    this.scheduleFrame();
  }

  private invalidateMarkers(): void {
    this.scheduleFrame();
  }

  private scheduleFrame(): void {
    if (this.isDestroyed || this.animationFrame !== 0) return;
    this.animationFrame = requestAnimationFrame(this.renderFrame);
  }

  private readonly renderFrame = (time: number): void => {
    this.animationFrame = 0;
    if (this.isDestroyed) return;

    const zoomWasActive = this.targetZoom !== null;
    this.advanceZoom(time);
    if (zoomWasActive) this.baseSceneDirty = true;
    this.draw(time);
    if (
      this.targetZoom !== null ||
      (this.satelliteCount > 0 && this.meshes && this.satelliteProgram) ||
      this.selectedOrbit !== undefined
    ) {
      this.scheduleFrame();
    }
  };

  private draw(time: number): void {
    if (
      !this.landProgram ||
      !this.borderProgram ||
      !this.globeGeometryProgram ||
      !this.atmosphereProgram ||
      !this.orbitProgram
    )
      return;
    if (!this.meshes) return;

    const isGlobe = this.mode === 'globe';
    const gl = this.gl;
    const centerLongitude = (this.centerLongitude * Math.PI) / 180;
    const centerLatitude = (this.centerLatitude * Math.PI) / 180;
    const rotation = createGlobeRotation(centerLongitude, centerLatitude);
    const globeScaleX = (2 * this.globeRadiusPixels) / this.width;
    const globeScaleY = (2 * this.globeRadiusPixels) / this.height;
    const mapScaleX = (2 * this.mapScalePixels) / this.width;
    const mapScaleY = (2 * this.mapScalePixels) / this.height;
    const mercatorWrapOffsets = isGlobe ? [] : this.visibleMercatorWrapOffsets(centerLongitude);
    this.updateHoveredSatellite(
      isGlobe,
      rotation,
      globeScaleX,
      globeScaleY,
      centerLongitude,
      mapScaleX,
      mapScaleY,
      mercatorWrapOffsets,
    );
    this.advanceSatelliteAppearance(time);

    if (this.baseSceneDirty) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFramebuffer);
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(...BACKGROUND_COLOR);
      gl.clear(gl.COLOR_BUFFER_BIT);

      if (isGlobe) {
        const viewSunDirection = rotateGlobePoint(
          { x: this.sunDirection[0], y: this.sunDirection[1], z: this.sunDirection[2] },
          centerLongitude,
          centerLatitude,
        );
        this.drawGlobeLand(rotation, globeScaleX, globeScaleY, this.sunDirection);
        this.drawGlobeBorders(rotation, globeScaleX, globeScaleY, this.sunDirection);
        this.drawAtmosphere(globeScaleX, globeScaleY, viewSunDirection);
      } else {
        this.drawMercatorLand(
          centerLongitude,
          centerLatitude,
          mapScaleX,
          mapScaleY,
          mercatorWrapOffsets,
        );

        gl.useProgram(this.borderProgram);
        this.setUniform2f(this.borderProgram, 'u_center', centerLongitude, centerLatitude);
        this.setUniform2f(this.borderProgram, 'u_mapScale', mapScaleX, mapScaleY);
        this.setUniform1f(this.borderProgram, 'u_centerMercatorY', mercatorY(this.centerLatitude));
        this.setUniform4f(this.borderProgram, 'u_color', BORDER_COLOR);
        gl.lineWidth(1);
        for (const offset of mercatorWrapOffsets) {
          this.setUniform1f(this.borderProgram, 'u_wrapOffset', offset);
          this.drawLines(this.borderProgram, this.meshes.countryBorderLines, 'a_mapPosition');
        }
      }

      this.baseSceneDirty = false;
    }

    this.drawCachedBaseScene();
    this.drawSelectedOrbit(
      isGlobe,
      rotation,
      globeScaleX,
      globeScaleY,
      centerLongitude,
      mapScaleX,
      mapScaleY,
      mercatorWrapOffsets,
      time,
    );
    this.drawSatelliteMarkers(
      isGlobe,
      rotation,
      globeScaleX,
      globeScaleY,
      centerLongitude,
      centerLatitude,
      mapScaleX,
      mapScaleY,
      mercatorWrapOffsets,
    );
  }

  private drawCachedBaseScene(): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.useProgram(this.sceneBlitProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sceneTexture);
    this.setUniform1i(this.sceneBlitProgram, 'u_sceneTexture', 0);
    this.bindMesh(this.sceneBlitProgram, this.screenQuadBuffer, 'a_position', 2);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private createSatelliteResources(): {
    vertexArray: WebGLVertexArrayObject;
    positionBuffer: WebGLBuffer;
  } {
    const gl = this.gl;
    const vertexArray = gl.createVertexArray();
    const positionBuffer = gl.createBuffer();
    if (!vertexArray || !positionBuffer) {
      throw new Error('Could not allocate the WebGL2 satellite marker buffers.');
    }

    gl.bindVertexArray(vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, 0, gl.DYNAMIC_DRAW);
    this.configureSatelliteAttribute(0, 3, 0);
    this.configureSatelliteAttribute(1, 2, 3 * Float32Array.BYTES_PER_ELEMENT);
    this.configureSatelliteAttribute(2, 3, 5 * Float32Array.BYTES_PER_ELEMENT);
    this.configureSatelliteAttribute(3, 2, 8 * Float32Array.BYTES_PER_ELEMENT);
    this.configureSatelliteAttribute(
      4,
      1,
      SATELLITE_POSITION_STRIDE * Float32Array.BYTES_PER_ELEMENT,
    );
    this.configureSatelliteAttribute(
      5,
      1,
      (SATELLITE_POSITION_STRIDE + 1) * Float32Array.BYTES_PER_ELEMENT,
    );
    this.configureSatelliteAttribute(
      6,
      1,
      (SATELLITE_POSITION_STRIDE + 2) * Float32Array.BYTES_PER_ELEMENT,
    );
    gl.bindVertexArray(null);

    return { vertexArray, positionBuffer };
  }

  private configureSatelliteAttribute(location: number, size: number, offset: number): void {
    const gl = this.gl;
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(
      location,
      size,
      gl.FLOAT,
      false,
      SATELLITE_RENDER_STRIDE * Float32Array.BYTES_PER_ELEMENT,
      offset,
    );
  }

  private getSatellitePointSize(isActive: boolean, isSelected: boolean): number {
    if (isActive) return ACTIVE_SATELLITE_POINT_SIZE_CSS_PIXELS;
    return isSelected
      ? SELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS
      : UNSELECTED_SATELLITE_POINT_SIZE_CSS_PIXELS;
  }

  private advanceSatelliteAppearance(time: number): void {
    const elapsed = Math.max(0, time - this.lastSatelliteAppearanceFrameTime);
    this.lastSatelliteAppearanceFrameTime = time;
    if (elapsed === 0 || this.satelliteCount === 0) return;

    const blend = 1 - Math.exp(-elapsed / SATELLITE_APPEARANCE_SMOOTHING_MS);
    let appearanceChanged = false;
    for (let index = 0; index < this.satelliteCount; index += 1) {
      const renderOffset = index * SATELLITE_RENDER_STRIDE;
      const selectionOffset = renderOffset + SATELLITE_POSITION_STRIDE;
      const opacityOffset = selectionOffset + 1;
      const pointSizeOffset = selectionOffset + 2;
      const isSelected = this.satellitePositions[selectionOffset] > 0.5;
      const isActive =
        this.activeSatelliteCatalogIndex !== null &&
        this.satelliteCatalogIndices[index] === this.activeSatelliteCatalogIndex;
      const targetOpacity =
        index === this.hoveredSatelliteIndex
          ? HOVERED_SATELLITE_OPACITY
          : isSelected
            ? SELECTED_SATELLITE_OPACITY
            : UNSELECTED_SATELLITE_OPACITY;
      const targetPointSize = this.getSatellitePointSize(isActive, isSelected);
      const currentOpacity = this.satellitePositions[opacityOffset];
      const remainingOpacity = targetOpacity - currentOpacity;
      const nextOpacity =
        Math.abs(remainingOpacity) < 0.002
          ? targetOpacity
          : currentOpacity + remainingOpacity * blend;
      const currentPointSize = this.satellitePositions[pointSizeOffset];
      const remainingPointSize = targetPointSize - currentPointSize;
      const nextPointSize =
        Math.abs(remainingPointSize) < 0.01
          ? targetPointSize
          : currentPointSize + remainingPointSize * blend;
      if (nextOpacity === currentOpacity && nextPointSize === currentPointSize) continue;
      this.satellitePositions[opacityOffset] = nextOpacity;
      this.satellitePositions[pointSizeOffset] = nextPointSize;
      appearanceChanged = true;
    }

    if (!appearanceChanged) return;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.satellitePositionBuffer);
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, this.satellitePositions);
  }

  private drawSatelliteMarkers(
    isGlobe: boolean,
    rotation: Float32Array,
    globeScaleX: number,
    globeScaleY: number,
    centerLongitude: number,
    centerLatitude: number,
    mapScaleX: number,
    mapScaleY: number,
    wrapOffsets: number[],
  ): void {
    if (!this.satelliteProgram || this.satelliteCount === 0) return;

    const gl = this.gl;
    const program = this.satelliteProgram;
    const progress = clamp(
      (Date.now() - this.satelliteSampleTime) / Math.max(this.satelliteSampleDurationMs, 1),
      0,
      1,
    );

    gl.useProgram(program);
    this.setUniform1i(program, 'u_isGlobe', isGlobe ? 1 : 0);
    this.setUniformMatrix3fv(program, 'u_rotation', rotation);
    this.setUniform2f(program, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform2f(program, 'u_mapScale', mapScaleX, mapScaleY);
    this.setUniform2f(program, 'u_center', centerLongitude, centerLatitude);
    this.setUniform1f(program, 'u_centerMercatorY', mercatorY(this.centerLatitude));
    this.setUniform1f(program, 'u_progress', progress);
    this.setUniform1f(program, 'u_pixelRatio', this.pixelRatio);
    this.setUniform1i(program, 'u_hoveredSatelliteIndex', this.hoveredSatelliteIndex);
    this.setUniform1f(
      program,
      'u_hoverRingGap',
      this.pixelRatio * SATELLITE_HOVER_RING_GAP_CSS_PIXELS,
    );
    this.setUniform1f(
      program,
      'u_hoverRingWidth',
      this.pixelRatio * SATELLITE_HOVER_RING_WIDTH_CSS_PIXELS,
    );

    gl.bindVertexArray(this.satelliteVertexArray);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    for (const offset of isGlobe ? [0] : wrapOffsets) {
      this.setUniform1f(program, 'u_wrapOffset', offset);
      gl.drawArrays(gl.POINTS, 0, this.satelliteCount);
    }

    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  private drawSelectedOrbit(
    isGlobe: boolean,
    rotation: Float32Array,
    globeScaleX: number,
    globeScaleY: number,
    centerLongitude: number,
    mapScaleX: number,
    mapScaleY: number,
    wrapOffsets: number[],
    time: number,
  ): void {
    const orbit = this.selectedOrbit;
    const program = this.orbitProgram;
    if (!orbit || !program) return;

    const gl = this.gl;
    gl.useProgram(program);
    this.setUniform1i(program, 'u_isGlobe', isGlobe ? 1 : 0);
    this.setUniformMatrix3fv(program, 'u_rotation', rotation);
    this.setUniform2f(program, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform2f(program, 'u_mapScale', mapScaleX, mapScaleY);
    this.setUniform2f(program, 'u_center', centerLongitude, 0);
    this.setUniform1f(program, 'u_centerMercatorY', mercatorY(this.centerLatitude));
    this.setUniform2f(program, 'u_viewportSize', this.width, this.height);
    this.setUniform1f(
      program,
      'u_revealProgress',
      clamp(
        (time - this.selectedOrbitRevealStartedAt) / SELECTED_ORBIT_REVEAL_DURATION_MS,
        0,
        1,
      ),
    );
    this.setUniform1f(program, 'u_segmentProgressStep', orbit.progressStep);
    const orbitElapsedTime = Math.max(0, time - this.selectedOrbitRevealStartedAt);
    const highlightCycleTime =
      orbitElapsedTime %
      (SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS + SELECTED_ORBIT_HIGHLIGHT_PAUSE_MS);
    const highlightFadeOutStart =
      SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS -
      SELECTED_ORBIT_HIGHLIGHT_FADE_MS -
      SELECTED_ORBIT_HIGHLIGHT_HIDDEN_BEFORE_END_MS;
    const fadeOutProgress = clamp(
      (highlightCycleTime - highlightFadeOutStart) / SELECTED_ORBIT_HIGHLIGHT_FADE_MS,
      0,
      1,
    );
    const easedFadeOut = fadeOutProgress * fadeOutProgress * (3 - 2 * fadeOutProgress);
    const highlightOpacity =
      highlightCycleTime < highlightFadeOutStart
        ? 1
        : highlightCycleTime < SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS -
            SELECTED_ORBIT_HIGHLIGHT_HIDDEN_BEFORE_END_MS
          ? 1 - easedFadeOut
          : 0;
    this.setUniform1f(
      program,
      'u_orbitPhase',
      Math.min(highlightCycleTime / SELECTED_ORBIT_HIGHLIGHT_TRAVEL_MS, 1),
    );
    this.setUniform1f(program, 'u_highlightOpacity', highlightOpacity);
    this.setUniform1f(
      program,
      'u_lineWidth',
      this.pixelRatio * SELECTED_ORBIT_LINE_WIDTH_CSS_PIXELS,
    );

    gl.bindVertexArray(orbit.vertexArray);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const offset of isGlobe ? [0] : wrapOffsets) {
      this.setUniform1f(program, 'u_wrapOffset', offset);
      gl.drawArrays(gl.TRIANGLES, 0, orbit.vertexCount);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  private setPointerPosition(clientX: number, clientY: number): void {
    this.pointerClientX = clientX;
    this.pointerClientY = clientY;
    this.invalidateMarkers();
  }

  private clearPointerPosition(): void {
    this.pointerClientX = null;
    this.pointerClientY = null;
    const shouldRedraw = this.hoveredSatelliteIndex >= 0 || this.hoverCandidateIndex >= 0;
    this.resetSatelliteHover();
    if (shouldRedraw) this.invalidateMarkers();
  }

  private handleSatelliteClick(clientX: number, clientY: number): void {
    if (this.satelliteCount === 0) {
      this.onSatelliteClick(null);
      return;
    }

    const isGlobe = this.mode === 'globe';
    const centerLongitude = (this.centerLongitude * Math.PI) / 180;
    const centerLatitude = (this.centerLatitude * Math.PI) / 180;
    const rotation = createGlobeRotation(centerLongitude, centerLatitude);
    const globeScaleX = (2 * this.globeRadiusPixels) / this.width;
    const globeScaleY = (2 * this.globeRadiusPixels) / this.height;
    const mapScaleX = (2 * this.mapScalePixels) / this.width;
    const mapScaleY = (2 * this.mapScalePixels) / this.height;
    const wrapOffsets = isGlobe ? [] : this.visibleMercatorWrapOffsets(centerLongitude);
    const markerIndex = this.updateHoveredSatellite(
      isGlobe,
      rotation,
      globeScaleX,
      globeScaleY,
      centerLongitude,
      mapScaleX,
      mapScaleY,
      wrapOffsets,
      clientX,
      clientY,
      false,
      false,
      SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS,
    );
    if (markerIndex < 0) {
      this.onSatelliteClick(null);
      return;
    }

    const catalogIndex = this.satelliteCatalogIndices[markerIndex];
    if (
      this.activeSatelliteCatalogIndex !== null &&
      catalogIndex !== this.activeSatelliteCatalogIndex
    ) {
      this.onSatelliteClick(null);
      return;
    }

    // Only activate a satellite whose delayed selected-particle outline is visible.
    if (markerIndex !== this.hoveredSatelliteIndex) return;

    this.onSatelliteClick(catalogIndex ?? null);
  }

  private resetSatelliteHover(): void {
    this.hoveredSatelliteIndex = -1;
    this.hoverCandidateIndex = -1;
    this.hoverCandidateStartedAt = 0;
  }

  private updateHoveredSatellite(
    isGlobe: boolean,
    rotation: Float32Array,
    globeScaleX: number,
    globeScaleY: number,
    centerLongitude: number,
    mapScaleX: number,
    mapScaleY: number,
    wrapOffsets: number[],
    clientX: number | null = this.pointerClientX,
    clientY: number | null = this.pointerClientY,
    applyHoverDelay = true,
    selectedOnly = true,
    hitRadiusCssPixels = SATELLITE_HOVER_HIT_RADIUS_CSS_PIXELS,
  ): number {
    if (clientX === null || clientY === null || this.satelliteCount === 0) {
      if (applyHoverDelay) this.resetSatelliteHover();
      return -1;
    }

    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const pointerX = (clientX - bounds.left) * pixelRatioX;
    const pointerY = (clientY - bounds.top) * pixelRatioY;
    if (pointerX < 0 || pointerX > this.width || pointerY < 0 || pointerY > this.height) {
      if (applyHoverDelay) this.resetSatelliteHover();
      return -1;
    }

    const progress = clamp(
      (Date.now() - this.satelliteSampleTime) / Math.max(this.satelliteSampleDurationMs, 1),
      0,
      1,
    );
    const hitRadiusSquared = hitRadiusCssPixels ** 2;
    let nearestIndex = -1;
    let nearestDistanceSquared = hitRadiusSquared;

    for (let index = 0; index < this.satelliteCount; index += 1) {
      const offset = index * SATELLITE_RENDER_STRIDE;
      if (selectedOnly && this.satellitePositions[offset + SATELLITE_POSITION_STRIDE] < 0.5) {
        continue;
      }
      let screenX: number;
      let screenY: number;

      if (isGlobe) {
        const worldX =
          this.satellitePositions[offset] * (1 - progress) +
          this.satellitePositions[offset + 5] * progress;
        const worldY =
          this.satellitePositions[offset + 1] * (1 - progress) +
          this.satellitePositions[offset + 6] * progress;
        const worldZ =
          this.satellitePositions[offset + 2] * (1 - progress) +
          this.satellitePositions[offset + 7] * progress;
        const viewX = rotation[0] * worldX + rotation[3] * worldY + rotation[6] * worldZ;
        const viewY = rotation[1] * worldX + rotation[4] * worldY + rotation[7] * worldZ;
        const viewZ = rotation[2] * worldX + rotation[5] * worldY + rotation[8] * worldZ;
        const projectedRadiusSquared = viewX ** 2 + viewY ** 2;
        const outsideEarthSilhouette = projectedRadiusSquared > 1;
        const inFrontOfEarth = viewZ >= Math.sqrt(Math.max(0, 1 - projectedRadiusSquared)) - 0.0001;
        if (!outsideEarthSilhouette && !inFrontOfEarth) continue;

        screenX = (viewX * globeScaleX * this.width) / 2 + this.width / 2;
        screenY = this.height / 2 - (viewY * globeScaleY * this.height) / 2;
      } else {
        const mapX =
          this.satellitePositions[offset + 3] * (1 - progress) +
          this.satellitePositions[offset + 8] * progress;
        const mapY =
          this.satellitePositions[offset + 4] * (1 - progress) +
          this.satellitePositions[offset + 9] * progress;
        let closestWrapDistanceSquared = Number.POSITIVE_INFINITY;
        let closestWrapX = 0;
        let closestWrapY = 0;

        for (const wrapOffset of wrapOffsets) {
          const relativeLongitude = mapX + wrapOffset - centerLongitude;
          if (Math.abs(relativeLongitude) > Math.PI + 0.000001) continue;
          const wrappedX = (relativeLongitude * mapScaleX * this.width) / 2 + this.width / 2;
          const wrappedY =
            this.height / 2 -
            ((mapY - mercatorY(this.centerLatitude)) * mapScaleY * this.height) / 2;
          const wrapDistanceSquared =
            ((wrappedX - pointerX) / pixelRatioX) ** 2 + ((wrappedY - pointerY) / pixelRatioY) ** 2;
          if (wrapDistanceSquared < closestWrapDistanceSquared) {
            closestWrapDistanceSquared = wrapDistanceSquared;
            closestWrapX = wrappedX;
            closestWrapY = wrappedY;
          }
        }

        if (!Number.isFinite(closestWrapDistanceSquared)) continue;
        screenX = closestWrapX;
        screenY = closestWrapY;
      }

      const distanceSquared =
        ((screenX - pointerX) / pixelRatioX) ** 2 + ((screenY - pointerY) / pixelRatioY) ** 2;
      if (distanceSquared < nearestDistanceSquared) {
        nearestIndex = index;
        nearestDistanceSquared = distanceSquared;
      }
    }

    if (!applyHoverDelay) return nearestIndex;

    const now = performance.now();
    if (nearestIndex !== this.hoverCandidateIndex) {
      this.hoverCandidateIndex = nearestIndex;
      this.hoverCandidateStartedAt = now;
    }

    this.hoveredSatelliteIndex =
      nearestIndex >= 0 && now - this.hoverCandidateStartedAt >= SATELLITE_HOVER_DELAY_MS
        ? nearestIndex
        : -1;
    return nearestIndex;
  }

  private visibleMercatorWrapOffsets(centerLongitude: number): number[] {
    const visibleHalfWidth = this.width / (2 * this.mapScalePixels);
    const firstWrap =
      Math.floor((centerLongitude - visibleHalfWidth - Math.PI) / (2 * Math.PI)) + 1;
    const lastWrap = Math.ceil((centerLongitude + visibleHalfWidth + Math.PI) / (2 * Math.PI)) - 1;
    const offsets: number[] = [];

    for (let wrap = firstWrap; wrap <= lastWrap; wrap += 1) {
      offsets.push(wrap * 2 * Math.PI);
    }

    return offsets;
  }

  private drawGlobeLand(
    rotation: Float32Array,
    globeScaleX: number,
    globeScaleY: number,
    sunDirection: Float32Array,
  ): void {
    const program = this.globeGeometryProgram;
    this.gl.useProgram(program);
    this.setUniformMatrix3fv(program, 'u_rotation', rotation);
    this.setUniform2f(program, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform1f(program, 'u_dayNightEnabled', this.dayNightEnabled ? 1 : 0);
    this.setUniform3f(program, 'u_sunDirection', sunDirection[0], sunDirection[1], sunDirection[2]);
    for (const command of this.meshes!.globeFillCommands) {
      if (command.water) continue;
      this.setUniform4f(program, 'u_color', LAND_COLOR);
      this.drawMeshRange(
        program,
        this.meshes!.globeSurface,
        command.firstVertex,
        command.vertexCount,
        'a_spherePosition',
      );
    }
  }

  private drawMercatorLand(
    centerLongitude: number,
    centerLatitude: number,
    mapScaleX: number,
    mapScaleY: number,
    wrapOffsets: number[],
  ): void {
    const program = this.landProgram;
    this.gl.useProgram(program);
    this.setUniform2f(program, 'u_center', centerLongitude, centerLatitude);
    this.setUniform2f(program, 'u_mapScale', mapScaleX, mapScaleY);
    this.setUniform1f(program, 'u_centerMercatorY', mercatorY(this.centerLatitude));

    for (const offset of wrapOffsets) {
      this.setUniform1f(program, 'u_wrapOffset', offset);
      for (const command of this.meshes!.mercatorFillCommands) {
        if (command.water) continue;
        this.setUniform4f(program, 'u_color', LAND_COLOR);
        this.drawMeshRange(
          program,
          this.meshes!.mercatorSurface,
          command.firstVertex,
          command.vertexCount,
          'a_mapPosition',
        );
      }
    }
  }

  private drawGlobeBorders(
    rotation: Float32Array,
    globeScaleX: number,
    globeScaleY: number,
    sunDirection: Float32Array,
  ): void {
    const gl = this.gl;
    gl.useProgram(this.globeGeometryProgram);
    this.setUniformMatrix3fv(this.globeGeometryProgram, 'u_rotation', rotation);
    this.setUniform2f(this.globeGeometryProgram, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform1f(this.globeGeometryProgram, 'u_dayNightEnabled', this.dayNightEnabled ? 1 : 0);
    this.setUniform3f(
      this.globeGeometryProgram,
      'u_sunDirection',
      sunDirection[0],
      sunDirection[1],
      sunDirection[2],
    );
    this.setUniform4f(this.globeGeometryProgram, 'u_color', BORDER_COLOR);
    gl.lineWidth(1);
    this.drawLines(
      this.globeGeometryProgram,
      this.meshes!.countryBorderGeoLines,
      'a_spherePosition',
    );
  }

  private drawAtmosphere(
    globeScaleX: number,
    globeScaleY: number,
    viewSunDirection: GlobePoint,
  ): void {
    const gl = this.gl;
    const program = this.atmosphereProgram;
    const bounds = this.canvas.getBoundingClientRect();
    const pixelsPerCssPixel = Math.max(
      this.width / Math.max(bounds.width, 1),
      this.height / Math.max(bounds.height, 1),
    );
    const strokeWidth = pixelsPerCssPixel / this.globeRadiusPixels;

    gl.useProgram(program);
    this.setUniform2f(program, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform1f(program, 'u_edgeExtent', 1 + strokeWidth * 5);
    this.setUniform1f(program, 'u_strokeWidth', strokeWidth);
    this.setUniform1f(program, 'u_dayNightEnabled', this.dayNightEnabled ? 1 : 0);
    this.setUniform3f(
      program,
      'u_sunDirection',
      viewSunDirection.x,
      viewSunDirection.y,
      viewSunDirection.z,
    );
    this.bindMesh(program, this.screenQuadBuffer, 'a_position', 2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.disable(gl.BLEND);
  }

  private drawMeshRange(
    program: WebGLProgram,
    mesh: MeshBuffer,
    firstVertex: number,
    vertexCount: number,
    attribute = 'a_geo',
  ): void {
    if (!mesh.buffer || vertexCount === 0) return;
    this.bindMesh(
      program,
      mesh.buffer,
      attribute,
      mesh.componentCount,
      mesh.componentType,
      mesh.normalized,
    );
    this.gl.drawArrays(this.gl.TRIANGLES, firstVertex, vertexCount);
  }

  private drawLines(program: WebGLProgram, mesh: MeshBuffer, attribute: string): void {
    if (!mesh.buffer || mesh.vertexCount === 0) return;
    this.bindMesh(
      program,
      mesh.buffer,
      attribute,
      mesh.componentCount,
      mesh.componentType,
      mesh.normalized,
    );
    this.gl.drawArrays(this.gl.LINES, 0, mesh.vertexCount);
  }

  private bindMesh(
    program: WebGLProgram,
    buffer: WebGLBuffer,
    attribute: string,
    size: number,
    type: number = this.gl.FLOAT,
    normalized = false,
  ): void {
    const location = this.getAttributeLocation(program, attribute);
    const current = this.meshBinding;
    if (
      current?.buffer === buffer &&
      current.location === location &&
      current.size === size &&
      current.type === type &&
      current.normalized === normalized
    )
      return;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.enableVertexAttribArray(location);
    this.gl.vertexAttribPointer(location, size, type, normalized, 0, 0);
    this.meshBinding = { buffer, location, size, type, normalized };
  }

  private setUniform1f(program: WebGLProgram, name: string, value: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform1f(location, value);
  }

  private setUniform1i(program: WebGLProgram, name: string, value: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform1i(location, value);
  }

  private setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform2f(location, x, y);
  }

  private setUniform3f(program: WebGLProgram, name: string, x: number, y: number, z: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform3f(location, x, y, z);
  }

  private setUniform4f(
    program: WebGLProgram,
    name: string,
    value: [number, number, number, number],
  ): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform4f(location, value[0], value[1], value[2], value[3]);
  }

  private setUniformMatrix3fv(program: WebGLProgram, name: string, value: Float32Array): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniformMatrix3fv(location, false, value);
  }

  private getUniformLocation(program: WebGLProgram, name: string): WebGLUniformLocation | null {
    let locations = this.uniformLocations.get(program);
    if (!locations) {
      locations = new Map<string, WebGLUniformLocation | null>();
      this.uniformLocations.set(program, locations);
    }
    if (!locations.has(name)) locations.set(name, this.gl.getUniformLocation(program, name));
    return locations.get(name) ?? null;
  }

  private getAttributeLocation(program: WebGLProgram, name: string): number {
    let locations = this.attributeLocations.get(program);
    if (!locations) {
      locations = new Map<string, number>();
      this.attributeLocations.set(program, locations);
    }
    if (!locations.has(name)) locations.set(name, this.gl.getAttribLocation(program, name));
    return locations.get(name) ?? -1;
  }
}

function createOrbitSegmentVertices(positions: Float32Array): Float32Array {
  const pointCount = positions.length / SATELLITE_ORBIT_POSITION_STRIDE;
  const segmentCount = pointCount - 1;
  const vertices = new Float32Array(
    (pointCount - 1) * ORBIT_QUAD_CORNERS.length * ORBIT_SEGMENT_VERTEX_STRIDE,
  );
  let vertexOffset = 0;

  for (let segment = 0; segment < pointCount - 1; segment += 1) {
    const startOffset = segment * SATELLITE_ORBIT_POSITION_STRIDE;
    const endOffset = startOffset + SATELLITE_ORBIT_POSITION_STRIDE;
    for (const [endpoint, side] of ORBIT_QUAD_CORNERS) {
      for (let component = 0; component < SATELLITE_ORBIT_POSITION_STRIDE; component += 1) {
        vertices[vertexOffset + component] = positions[startOffset + component];
        vertices[vertexOffset + 5 + component] = positions[endOffset + component];
      }
      vertices[vertexOffset + 10] = endpoint;
      vertices[vertexOffset + 11] = side;
      vertices[vertexOffset + 12] =
        (segment + (endpoint === 1 ? 1 : 0)) / segmentCount;
      vertexOffset += ORBIT_SEGMENT_VERTEX_STRIDE;
    }
  }

  return vertices;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function globeMovementSensitivity(zoom: number): number {
  return Math.min(
    1,
    MIN_ZOOMED_OUT_DRAG_SENSITIVITY + (1 - MIN_ZOOMED_OUT_DRAG_SENSITIVITY) * zoom,
  );
}

function projectGlobeZoomAnchor(x: number, y: number): GlobePoint {
  const radiusSquared = x ** 2 + y ** 2;
  if (radiusSquared <= 0.5) return { x, y, z: Math.sqrt(1 - radiusSquared) };

  const radius = Math.sqrt(radiusSquared);
  const z = 0.5 / radius;
  const length = Math.hypot(radius, z);
  return { x: x / length, y: y / length, z: z / length };
}

interface GlobePoint {
  x: number;
  y: number;
  z: number;
}

function rotateGlobePoint(point: GlobePoint, longitude: number, latitude: number): GlobePoint {
  const sinLongitude = Math.sin(longitude);
  const cosLongitude = Math.cos(longitude);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const rotatedZ = sinLongitude * point.x + cosLongitude * point.z;
  return {
    x: cosLongitude * point.x - sinLongitude * point.z,
    y: cosLatitude * point.y - sinLatitude * rotatedZ,
    z: sinLatitude * point.y + cosLatitude * rotatedZ,
  };
}

function inverseRotateGlobePoint(
  point: GlobePoint,
  longitude: number,
  latitude: number,
): GlobePoint {
  const sinLongitude = Math.sin(longitude);
  const cosLongitude = Math.cos(longitude);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);
  const unpitchedY = cosLatitude * point.y + sinLatitude * point.z;
  const unpitchedZ = -sinLatitude * point.y + cosLatitude * point.z;
  return {
    x: cosLongitude * point.x + sinLongitude * unpitchedZ,
    y: unpitchedY,
    z: -sinLongitude * point.x + cosLongitude * unpitchedZ,
  };
}

function findGlobeOrientationForPoint(
  surfacePoint: GlobePoint,
  targetPoint: GlobePoint,
  currentLongitude: number,
  currentLatitude: number,
): { longitude: number; latitude: number } {
  const horizontalLength = Math.hypot(surfacePoint.x, surfacePoint.z);
  const longitudeRatio =
    horizontalLength < 1e-8 ? 0 : clamp(targetPoint.x / horizontalLength, -1, 1);

  const longitudeOffset = Math.acos(clamp(longitudeRatio, -1, 1));
  const pointLongitude = Math.atan2(surfacePoint.z, surfacePoint.x);
  const longitudeStability = smoothstep(horizontalLength / GLOBE_ZOOM_POLE_STABILITY);
  const latitudeLimit = (85 * Math.PI) / 180;
  let best: { longitude: number; latitude: number; error: number; movement: number } | undefined;

  for (const candidate of [longitudeOffset - pointLongitude, -longitudeOffset - pointLongitude]) {
    const solvedLongitude = nearestEquivalentAngle(candidate, currentLongitude);
    const longitude =
      currentLongitude + normalizeRadians(solvedLongitude - currentLongitude) * longitudeStability;
    const rotatedZ = Math.sin(longitude) * surfacePoint.x + Math.cos(longitude) * surfacePoint.z;
    const latitude = clamp(
      nearestEquivalentAngle(
        Math.atan2(targetPoint.z, targetPoint.y) - Math.atan2(rotatedZ, surfacePoint.y),
        currentLatitude,
      ),
      -latitudeLimit,
      latitudeLimit,
    );
    const projected = rotateGlobePoint(surfacePoint, longitude, latitude);
    const error = Math.hypot(
      projected.x - targetPoint.x,
      projected.y - targetPoint.y,
      projected.z - targetPoint.z,
    );
    const movement = Math.hypot(
      normalizeRadians(longitude - currentLongitude),
      normalizeRadians(latitude - currentLatitude),
    );

    if (
      !best ||
      error < best.error - GLOBE_ORIENTATION_ERROR_TOLERANCE ||
      (Math.abs(error - best.error) <= GLOBE_ORIENTATION_ERROR_TOLERANCE &&
        movement < best.movement)
    ) {
      best = { longitude, latitude, error, movement };
    }
  }

  const result = best ?? { longitude: currentLongitude, latitude: currentLatitude };
  return { longitude: result.longitude, latitude: result.latitude };
}

function smoothstep(value: number): number {
  const clampedValue = clamp(value, 0, 1);
  return clampedValue * clampedValue * (3 - 2 * clampedValue);
}

function nearestEquivalentAngle(angle: number, reference: number): number {
  return reference + normalizeRadians(angle - reference);
}

function normalizeRadians(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Return the Sun's Earth-fixed unit vector for the supplied UTC instant. */
function calculateSunDirection(date: Date): Float32Array {
  const julianDate = date.getTime() / 86_400_000 + 2_440_587.5;
  const centuries = (julianDate - 2_451_545) / 36_525;
  const meanLongitude = normalizeDegrees(
    280.46646 + centuries * (36_000.76983 + centuries * 0.0003032),
  );
  const meanAnomaly = normalizeDegrees(
    357.52911 + centuries * (35_999.05029 - centuries * 0.0001537),
  );
  const anomalyRadians = (meanAnomaly * Math.PI) / 180;
  const equationOfCenter =
    Math.sin(anomalyRadians) * (1.914602 - centuries * (0.004817 + 0.000014 * centuries)) +
    Math.sin(2 * anomalyRadians) * (0.019993 - 0.000101 * centuries) +
    Math.sin(3 * anomalyRadians) * 0.000289;
  const omega = ((125.04 - 1934.136 * centuries) * Math.PI) / 180;
  const apparentLongitude = meanLongitude + equationOfCenter - 0.00569 - 0.00478 * Math.sin(omega);
  const meanObliquity =
    23 +
    (26 + (21.448 - centuries * (46.815 + centuries * (0.00059 - centuries * 0.001813))) / 60) / 60;
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega);
  const apparentLongitudeRadians = (apparentLongitude * Math.PI) / 180;
  const obliquityRadians = (obliquity * Math.PI) / 180;
  const rightAscension = Math.atan2(
    Math.cos(obliquityRadians) * Math.sin(apparentLongitudeRadians),
    Math.cos(apparentLongitudeRadians),
  );
  const declination = Math.asin(Math.sin(obliquityRadians) * Math.sin(apparentLongitudeRadians));

  // Greenwich apparent sidereal time rotates the equatorial Sun position into Earth-fixed longitude.
  const siderealDegrees =
    280.46061837 +
    360.98564736629 * (julianDate - 2_451_545) +
    0.000387933 * centuries ** 2 -
    centuries ** 3 / 38_710_000 -
    0.00478 * Math.sin(omega) * Math.cos(obliquityRadians);
  const subsolarLongitude = rightAscension - (normalizeDegrees(siderealDegrees) * Math.PI) / 180;
  const cosDeclination = Math.cos(declination);

  return new Float32Array([
    cosDeclination * Math.sin(subsolarLongitude),
    Math.sin(declination),
    cosDeclination * Math.cos(subsolarLongitude),
  ]);
}

function normalizeDegrees(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

function createGlobeRotation(longitude: number, latitude: number): Float32Array {
  const sinLongitude = Math.sin(longitude);
  const cosLongitude = Math.cos(longitude);
  const sinLatitude = Math.sin(latitude);
  const cosLatitude = Math.cos(latitude);

  return new Float32Array([
    cosLongitude,
    -sinLatitude * sinLongitude,
    cosLatitude * sinLongitude,
    0,
    cosLatitude,
    sinLatitude,
    -sinLongitude,
    -sinLatitude * cosLongitude,
    cosLatitude * cosLongitude,
  ]);
}
