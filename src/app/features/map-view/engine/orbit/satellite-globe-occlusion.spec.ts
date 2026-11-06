import { readFileSync } from 'node:fs';

const vertexShader = readFileSync('public/map-view/shaders/satellite-points.vert.glsl', 'utf8');

describe('satellite globe occlusion shader', () => {
  it('keeps front-side and orbital-limb markers visible while hiding points behind Earth', () => {
    expect(vertexShader).toContain(
      'float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));',
    );
    expect(vertexShader).toContain('bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;');
    expect(vertexShader).toContain(
      'bool inFrontOfEarth = viewPosition.z >= nearEarthSurfaceZ - 0.0001;',
    );
    expect(vertexShader).toContain(
      'v_visible = outsideEarthSilhouette || inFrontOfEarth ? 1.0 : 0.0;',
    );

    expect(isVisible({ x: 0, y: 0, z: 2 })).toBe(true);
    expect(isVisible({ x: 0, y: 0, z: -2 })).toBe(false);
    expect(isVisible({ x: 1.2, y: 0, z: -1 })).toBe(true);
  });
});

function isVisible(point: { x: number; y: number; z: number }): boolean {
  const projectedRadiusSquared = point.x ** 2 + point.y ** 2;
  const nearEarthSurfaceZ = Math.sqrt(Math.max(0, 1 - projectedRadiusSquared));
  const outsideEarthSilhouette = projectedRadiusSquared > 1;
  const inFrontOfEarth = point.z >= nearEarthSurfaceZ - 0.0001;
  return outsideEarthSilhouette || inFrontOfEarth;
}
