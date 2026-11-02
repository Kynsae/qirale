import {
  buildLandMeshes,
  type FillDrawCommand,
  latitudeFromMercatorY,
  mercatorY,
  parsePolygonShapefile,
  wrapLongitude,
} from './map-geometry';

export type MapViewMode = 'globe' | 'mercator';

// Ocean fill color as normalized red, green, blue, and alpha channels.
const OCEAN_COLOR: [number, number, number, number] = [0.1, 0.1, 0.1, 1];
// Land fill color as normalized red, green, blue, and alpha channels.
const LAND_COLOR: [number, number, number, number] = [0.15, 0.15, 0.15, 1];
// Country border color as normalized red, green, blue, and alpha channels.
const BORDER_COLOR: [number, number, number, number] = [0.3, 0.3, 0.3, 1];
// Canvas clear color as normalized red, green, blue, and alpha channels.
const BACKGROUND_COLOR: [number, number, number, number] = [0.0, 0.0, 0.0, 1];
// Maximum backing-store pixels per CSS pixel on either canvas axis.
const MAX_DEVICE_PIXEL_RATIO = 2;
// Mercator map extent in projected coordinates; its vertical bounds are −π through π.
const MERCATOR_LIMIT = Math.PI;
// Lowest allowed globe scale multiplier relative to the globe's base radius.
const MIN_GLOBE_ZOOM = 0.8;
// Lowest allowed map scale multiplier; 1 keeps the projected world at screen width.
const MIN_MAP_ZOOM = 1;
// Highest allowed globe scale multiplier relative to the globe's base radius.
const MAX_GLOBE_ZOOM = 10;
// Highest allowed map scale multiplier relative to the width-fit scale.
const MAX_MAP_ZOOM = 10;
// Time in milliseconds for pointer velocity to decay by roughly two-thirds.
const INERTIA_DECAY_TIME_MS = 300;
// Stop the inertial pan once movement falls below 15 CSS pixels per second.
const MIN_INERTIA_SPEED = 0.015;
// Limit large pointer spikes from producing an excessive inertial fling.
const MAX_INERTIA_SPEED = 2.5;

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

/** Native WebGL2 renderer for the local Natural Earth land polygons. */
export class MapRenderer {
  private readonly gl: WebGL2RenderingContext;
  private oceanProgram!: WebGLProgram;
  private landProgram!: WebGLProgram;
  private borderProgram!: WebGLProgram;
  private globeGeometryProgram!: WebGLProgram;
  private readonly oceanBuffer: WebGLBuffer;
  private readonly resizeObserver?: ResizeObserver;
  private readonly uniformLocations = new WeakMap<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  private readonly attributeLocations = new WeakMap<WebGLProgram, Map<string, number>>();
  private meshBinding?: {
    buffer: WebGLBuffer;
    location: number;
    size: number;
    type: number;
    normalized: boolean;
  };
  private meshes?: MeshCollection;
  private mode: MapViewMode = 'globe';
  private centerLongitude = 0;
  private centerLatitude = 0;
  private zoom = 1;
  private width = 0;
  private height = 0;
  private mapScalePixels = 0;
  private globeRadiusPixels = 0;
  private dragPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastPointerTime = 0;
  private pointerVelocityX = 0;
  private pointerVelocityY = 0;
  private inertiaVelocityX = 0;
  private inertiaVelocityY = 0;
  private inertiaLastTime = 0;
  private inertiaFrame = 0;
  private animationFrame = 0;
  private isDestroyed = false;

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.dragPointerId !== null) return;
    this.stopInertia();
    this.dragPointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.lastPointerTime = event.timeStamp;
    this.pointerVelocityX = 0;
    this.pointerVelocityY = 0;
    this.canvas.setPointerCapture(event.pointerId);
    this.canvas.classList.add('is-dragging');
    event.preventDefault();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.dragPointerId) return;
    
    const deltaX = event.clientX - this.lastPointerX;
    const deltaY = event.clientY - this.lastPointerY;

    const elapsed = Math.max(event.timeStamp - this.lastPointerTime, 1);
    
    this.pointerVelocityX += (deltaX / elapsed - this.pointerVelocityX);
    this.pointerVelocityY += (deltaY / elapsed - this.pointerVelocityY);
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.lastPointerTime = event.timeStamp;
    
    this.pan(deltaX, deltaY);
  };

  private readonly onPointerEnd = (event: PointerEvent): void => {
    this.dragPointerId = null;
    this.canvas.classList.remove('is-dragging');

    // Abort if the last recorded pointerMovement is older than 200ms.
    if (event.timeStamp - this.lastPointerTime > 200) return;
    
    // Start inertia only if mouse velocity is more than 0.1
    if (
      Math.abs(this.pointerVelocityX) > 0.1 || 
      Math.abs(this.pointerVelocityY) > 0.1
    ) {
      this.startInertia(this.pointerVelocityX, this.pointerVelocityY);
    }
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) return;
    this.stopInertia();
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
      stencil: false,
    });
    if (!context) {
      throw new Error('WebGL2 is unavailable in this browser.');
    }
    this.gl = context;
    this.gl.clearColor(...BACKGROUND_COLOR);
    this.gl.disable(this.gl.DEPTH_TEST);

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
    const [
      response,
      oceanVertex,
      oceanFragment,
      landVertex,
      landFragment,
      borderVertex,
      borderFragment,
      globeVertex,
      globeFragment,
    ] = await Promise.all([
      fetch(url),
      loadShaderSource('ocean.vert.glsl'),
      loadShaderSource('ocean.frag.glsl'),
      loadShaderSource('mercator-land.vert.glsl'),
      loadShaderSource('mercator-land.frag.glsl'),
      loadShaderSource('mercator-borders.vert.glsl'),
      loadShaderSource('mercator-borders.frag.glsl'),
      loadShaderSource('globe-geometry.vert.glsl'),
      loadShaderSource('globe-geometry.frag.glsl'),
    ]);
    if (this.isDestroyed) return;
    if (!response.ok) {
      throw new Error(`Could not load the local map data (HTTP ${response.status}).`);
    }

    const polygons = parsePolygonShapefile(await response.arrayBuffer());
    const data = buildLandMeshes(polygons);
    this.oceanProgram = createProgram(this.gl, oceanVertex, oceanFragment);
    this.landProgram = createProgram(this.gl, landVertex, landFragment);
    this.borderProgram = createProgram(this.gl, borderVertex, borderFragment);
    this.globeGeometryProgram = createProgram(this.gl, globeVertex, globeFragment);
    this.meshes = {
      globeSurface: this.createMesh(data.globeSurface, 3, true),
      globeFillCommands: data.globeFillCommands,
      mercatorSurface: this.createMesh(data.mercatorSurface),
      mercatorFillCommands: data.mercatorFillCommands,
      countryBorderLines: this.createMesh(data.countryBorderLines),
      countryBorderGeoLines: this.createMesh(data.countryBorderGeoLines, 3, true),
    };
    this.invalidate();
  }

  setMode(mode: MapViewMode): void {
    if (this.mode === mode) return;
    this.stopInertia();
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

  zoomIn(): void {
    this.stopInertia();
    this.zoomBy(1.25);
  }

  zoomOut(): void {
    this.stopInertia();
    this.zoomBy(1 / 1.25);
  }

  destroy(): void {
    this.isDestroyed = true;
    cancelAnimationFrame(this.animationFrame);
    this.stopInertia();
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
    if (this.oceanProgram) gl.deleteProgram(this.oceanProgram);
    if (this.landProgram) gl.deleteProgram(this.landProgram);
    if (this.borderProgram) gl.deleteProgram(this.borderProgram);
    if (this.globeGeometryProgram) gl.deleteProgram(this.globeGeometryProgram);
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
    this.zoom = clamp(
      this.zoom,
      this.mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM,
      this.mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM,
    );
    this.updateScales();
    if (this.mode === 'mercator') this.constrainMercatorCenter();
    this.gl.viewport(0, 0, width, height);
    this.invalidate();
  };

  private pan(deltaX: number, deltaY: number): void {
    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const pixelDeltaX = deltaX * pixelRatioX;
    const pixelDeltaY = deltaY * pixelRatioY;

    if (this.mode === 'globe') {
      this.centerLongitude = wrapLongitude(this.centerLongitude - (pixelDeltaX * 90) / this.globeRadiusPixels);
      this.centerLatitude = clamp(this.centerLatitude + (pixelDeltaY * 90) / this.globeRadiusPixels, -85, 85);
    } else {
      const longitudeDelta = (pixelDeltaX / this.mapScalePixels) * (180 / Math.PI);
      const mercatorDelta = pixelDeltaY / this.mapScalePixels;
      const centerY = this.clampMercatorCenterY(mercatorY(this.centerLatitude) + mercatorDelta);
      this.centerLongitude = wrapLongitude(this.centerLongitude - longitudeDelta);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    }
    this.invalidate();
  }

  private startInertia(velocityX: number, velocityY: number): void {
    const speed = Math.hypot(velocityX, velocityY);
    if (speed < MIN_INERTIA_SPEED) return;
    const speedScale = Math.min(1, MAX_INERTIA_SPEED / speed);
    this.inertiaVelocityX = velocityX * speedScale;
    this.inertiaVelocityY = velocityY * speedScale;
    this.inertiaLastTime = performance.now();
    this.inertiaFrame = requestAnimationFrame(this.stepInertia);
  }

  private readonly stepInertia = (time: number): void => {
    this.inertiaFrame = 0;
    if (this.isDestroyed || this.dragPointerId !== null) return;

    const elapsed = time - this.inertiaLastTime;
    this.inertiaLastTime = time;
    if (elapsed > 100) {
      this.stopInertia();
      return;
    }

    const deltaTime = clamp(elapsed, 0, 32);
    this.pan(this.inertiaVelocityX * deltaTime, this.inertiaVelocityY * deltaTime);
    const decay = Math.exp(-deltaTime / INERTIA_DECAY_TIME_MS);
    this.inertiaVelocityX *= decay;
    this.inertiaVelocityY *= decay;

    if (Math.hypot(this.inertiaVelocityX, this.inertiaVelocityY) < MIN_INERTIA_SPEED) return;
    this.inertiaFrame = requestAnimationFrame(this.stepInertia);
  };

  private stopInertia(): void {
    if (this.inertiaFrame !== 0) cancelAnimationFrame(this.inertiaFrame);
    this.inertiaFrame = 0;
    this.inertiaVelocityX = 0;
    this.inertiaVelocityY = 0;
  }

  private zoomBy(factor: number, clientX?: number, clientY?: number): void {
    const minZoom = this.mode === 'globe' ? MIN_GLOBE_ZOOM : MIN_MAP_ZOOM;
    const maxZoom = this.mode === 'globe' ? MAX_GLOBE_ZOOM : MAX_MAP_ZOOM;
    const nextZoom = clamp(this.zoom * factor, minZoom, maxZoom);
    if (nextZoom === this.zoom) return;
    const oldMapScale = this.mapScalePixels;
    const oldGlobeRadius = this.globeRadiusPixels;
    this.zoom = nextZoom;
    this.updateScales();

    const bounds = this.canvas.getBoundingClientRect();
    const pixelRatioX = this.width / Math.max(bounds.width, 1);
    const pixelRatioY = this.height / Math.max(bounds.height, 1);
    const focusX = ((clientX ?? bounds.left + bounds.width / 2) - (bounds.left + bounds.width / 2)) * pixelRatioX;
    const focusY = ((bounds.top + bounds.height / 2) - (clientY ?? bounds.top + bounds.height / 2)) * pixelRatioY;

    if (this.mode === 'mercator') {
      const focusLongitude = this.centerLongitude * Math.PI / 180 + focusX / oldMapScale;
      const focusMercatorY = mercatorY(this.centerLatitude) + focusY / oldMapScale;
      this.centerLongitude = wrapLongitude((focusLongitude - focusX / this.mapScalePixels) * 180 / Math.PI);
      const centerY = this.clampMercatorCenterY(focusMercatorY - focusY / this.mapScalePixels);
      this.centerLatitude = latitudeFromMercatorY(centerY);
    } else {
      const oldFocusX = focusX / oldGlobeRadius;
      const oldFocusY = focusY / oldGlobeRadius;
      const oldFocusRadiusSquared = oldFocusX ** 2 + oldFocusY ** 2;
      if (oldFocusRadiusSquared <= 1) {
        const surfacePoint = inverseRotateGlobePoint({
          x: oldFocusX,
          y: oldFocusY,
          z: Math.sqrt(1 - oldFocusRadiusSquared),
        }, this.centerLongitude * Math.PI / 180, this.centerLatitude * Math.PI / 180);
        const newFocusX = focusX / this.globeRadiusPixels;
        const newFocusY = focusY / this.globeRadiusPixels;
        const newFocusRadiusSquared = newFocusX ** 2 + newFocusY ** 2;
        if (newFocusRadiusSquared <= 1) {
          const targetPoint = {
            x: newFocusX,
            y: newFocusY,
            z: Math.sqrt(1 - newFocusRadiusSquared),
          };
          const orientation = findGlobeOrientationForPoint(
            surfacePoint,
            targetPoint,
            this.centerLongitude * Math.PI / 180,
            this.centerLatitude * Math.PI / 180,
          );
          if (orientation) {
            this.centerLongitude = wrapLongitude(orientation.longitude * 180 / Math.PI);
            this.centerLatitude = clamp(orientation.latitude * 180 / Math.PI, -85, 85);
          }
        }
      }
    }

    this.updateScales();
    this.invalidate();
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

  private createMesh(data: Float32Array | Int16Array, componentCount = 2, normalized = false): MeshBuffer {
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
    if (this.isDestroyed || this.animationFrame !== 0) return;
    this.animationFrame = requestAnimationFrame(() => {
      this.animationFrame = 0;
      this.draw();
    });
  }

  private draw(): void {
    if (!this.oceanProgram || !this.landProgram || !this.borderProgram || !this.globeGeometryProgram) return;
    const isGlobe = this.mode === 'globe';
    const gl = this.gl;
    gl.clearColor(...(isGlobe ? BACKGROUND_COLOR : OCEAN_COLOR));
    gl.clear(gl.COLOR_BUFFER_BIT);

    const centerLongitude = this.centerLongitude * Math.PI / 180;
    const centerLatitude = this.centerLatitude * Math.PI / 180;
    const globeScaleX = (2 * this.globeRadiusPixels) / this.width;
    const globeScaleY = (2 * this.globeRadiusPixels) / this.height;
    const mapScaleX = (2 * this.mapScalePixels) / this.width;
    const mapScaleY = (2 * this.mapScalePixels) / this.height;
    const mercatorWrapOffsets = this.visibleMercatorWrapOffsets(centerLongitude);

    if (isGlobe) {
      gl.useProgram(this.oceanProgram);
      this.setUniform2f(this.oceanProgram, 'u_globeScale', globeScaleX, globeScaleY);
      this.setUniform4f(this.oceanProgram, 'u_oceanColor', OCEAN_COLOR);
      this.bindMesh(this.oceanProgram, this.oceanBuffer, 'a_position', 2);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    if (!this.meshes) return;
    if (isGlobe) {
      const rotation = createGlobeRotation(centerLongitude, centerLatitude);
      this.drawGlobeLand(rotation, globeScaleX, globeScaleY);
      this.drawGlobeBorders(rotation, globeScaleX, globeScaleY);
      return;
    }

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

  private visibleMercatorWrapOffsets(centerLongitude: number): number[] {
    const visibleHalfWidth = this.width / (2 * this.mapScalePixels);
    const firstWrap = Math.floor((centerLongitude - visibleHalfWidth - Math.PI) / (2 * Math.PI)) + 1;
    const lastWrap = Math.ceil((centerLongitude + visibleHalfWidth + Math.PI) / (2 * Math.PI)) - 1;
    const offsets: number[] = [];

    for (let wrap = firstWrap; wrap <= lastWrap; wrap += 1) {
      offsets.push(wrap * 2 * Math.PI);
    }

    return offsets;
  }

  private drawGlobeLand(rotation: Float32Array, globeScaleX: number, globeScaleY: number): void {
    const program = this.globeGeometryProgram;
    this.gl.useProgram(program);
    this.setUniformMatrix3fv(program, 'u_rotation', rotation);
    this.setUniform2f(program, 'u_globeScale', globeScaleX, globeScaleY);
    for (const command of this.meshes!.globeFillCommands) {
      this.setUniform4f(program, 'u_color', command.water ? OCEAN_COLOR : LAND_COLOR);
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
        this.setUniform4f(program, 'u_color', command.water ? OCEAN_COLOR : LAND_COLOR);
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

  private drawGlobeBorders(rotation: Float32Array, globeScaleX: number, globeScaleY: number): void {
    const gl = this.gl;
    gl.useProgram(this.globeGeometryProgram);
    this.setUniformMatrix3fv(this.globeGeometryProgram, 'u_rotation', rotation);
    this.setUniform2f(this.globeGeometryProgram, 'u_globeScale', globeScaleX, globeScaleY);
    this.setUniform4f(this.globeGeometryProgram, 'u_color', BORDER_COLOR);
    gl.lineWidth(1);
    this.drawLines(this.globeGeometryProgram, this.meshes!.countryBorderGeoLines, 'a_spherePosition');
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
      current?.buffer === buffer
      && current.location === location
      && current.size === size
      && current.type === type
      && current.normalized === normalized
    ) return;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, buffer);
    this.gl.enableVertexAttribArray(location);
    this.gl.vertexAttribPointer(location, size, type, normalized, 0, 0);
    this.meshBinding = { buffer, location, size, type, normalized };
  }

  private setUniform1f(program: WebGLProgram, name: string, value: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform1f(location, value);
  }

  private setUniform2f(program: WebGLProgram, name: string, x: number, y: number): void {
    const location = this.getUniformLocation(program, name);
    this.gl.uniform2f(location, x, y);
  }

  private setUniform4f(program: WebGLProgram, name: string, value: [number, number, number, number]): void {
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

async function loadShaderSource(fileName: string): Promise<string> {
  const url = new URL(`shaders/${fileName}`, document.baseURI).toString();
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) {
    throw new Error(
      `Could not load the local shader source "${fileName}" from ${response.url || url} (HTTP ${response.status}).`,
    );
  }
  const source = (await response.text()).replace(/^\uFEFF/, '');
  if (!source.trimStart().startsWith('#version 300 es')) {
    const preview = source.trimStart().slice(0, 80).replace(/\s+/g, ' ');
    throw new Error(
      `The local shader source "${fileName}" from ${response.url || url} is not GLSL. ` +
        `The server may have returned the app's HTML fallback: "${preview}".`,
    );
  }
  return source;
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

function inverseRotateGlobePoint(point: GlobePoint, longitude: number, latitude: number): GlobePoint {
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
): { longitude: number; latitude: number } | null {
  const horizontalLength = Math.hypot(surfacePoint.x, surfacePoint.z);
  if (horizontalLength < 1e-8) return null;

  const longitudeRatio = targetPoint.x / horizontalLength;
  if (Math.abs(longitudeRatio) > 1 + 1e-8) return null;

  const longitudeOffset = Math.acos(clamp(longitudeRatio, -1, 1));
  const pointLongitude = Math.atan2(surfacePoint.z, surfacePoint.x);
  const latitudeLimit = 85 * Math.PI / 180;
  let best: { longitude: number; latitude: number; error: number; movement: number } | undefined;

  for (const candidate of [longitudeOffset - pointLongitude, -longitudeOffset - pointLongitude]) {
    const longitude = nearestEquivalentAngle(candidate, currentLongitude);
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

    if (!best || error < best.error - 1e-9 || (Math.abs(error - best.error) <= 1e-9 && movement < best.movement)) {
      best = { longitude, latitude, error, movement };
    }
  }

  return best ? { longitude: best.longitude, latitude: best.latitude } : null;
}

function nearestEquivalentAngle(angle: number, reference: number): number {
  return reference + normalizeRadians(angle - reference);
}

function normalizeRadians(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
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
