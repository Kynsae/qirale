#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec4 a_state;
layout(location = 1) in float a_opacity;
layout(location = 2) in vec2 a_sampleTiming;

uniform sampler2D u_satelliteSamples;
uniform int u_satellitesPerTextureRow;
uniform int u_texelsPerSatellite;
uniform int u_sampleCount;
uniform int u_positionOverrideIndex;
uniform vec4 u_positionOverride;
uniform float u_positionOverrideMercatorY;
uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_elapsedSinceSampleEpoch;
uniform float u_pixelRatio;
uniform int u_hoveredSatelliteIndex;
uniform float u_hoverRingGap;
uniform float u_hoverRingWidth;

flat out float v_visible;
flat out float v_isHovered;
flat out float v_pointSize;
flat out float v_renderedSize;
flat out float v_opacity;
flat out float v_isActive;
out float v_relativeLongitude;

const float PI = 3.1415926535897932384626433832795;
const float EARTH_POLAR_RADIUS_RATIO = 0.9966471893352525;

ivec2 satelliteTexelCoordinate(int texelIndex) {
  int satelliteIndex = gl_VertexID;
  int textureRow = satelliteIndex / u_satellitesPerTextureRow;
  int satelliteInRow = satelliteIndex - textureRow * u_satellitesPerTextureRow;
  int firstTexel = satelliteInRow * u_texelsPerSatellite;
  return ivec2(firstTexel + texelIndex, textureRow);
}

vec4 getPositionSample(int index) {
  return texelFetch(u_satelliteSamples, satelliteTexelCoordinate(index), 0);
}

vec3 getGlobeSample(int index) {
  return getPositionSample(index).xyz;
}

float getMercatorYSample(int index) {
  int mercatorTexel = u_sampleCount + index / 4;
  int component = index - (index / 4) * 4;
  vec4 packedY = texelFetch(
    u_satelliteSamples,
    satelliteTexelCoordinate(mercatorTexel),
    0
  );
  if (component == 0) return packedY.x;
  if (component == 1) return packedY.y;
  if (component == 2) return packedY.z;
  return packedY.w;
}

vec2 getMapSample(int index) {
  return vec2(getPositionSample(index).w, getMercatorYSample(index));
}

float getSatelliteProgress() {
  return max(
    (u_elapsedSinceSampleEpoch - a_sampleTiming.x) / max(a_sampleTiming.y, 1.0),
    0.0
  );
}

vec3 safeNormalize(vec3 vector) {
  float vectorLength = length(vector);
  return vectorLength < 0.00000001 ? vec3(1.0, 0.0, 0.0) : vector / vectorLength;
}

float earthSurfaceRadius(vec3 direction) {
  return inversesqrt(
    direction.x * direction.x +
    direction.y * direction.y +
    direction.z * direction.z / (EARTH_POLAR_RADIUS_RATIO * EARTH_POLAR_RADIUS_RATIO)
  );
}

vec3 sphericalInterpolate(vec3 start, vec3 end, float progress) {
  float cosine = clamp(dot(start, end), -1.0, 1.0);
  if (cosine > 0.9995) return safeNormalize(mix(start, end, progress));
  float angle = acos(cosine);
  float sine = sin(angle);
  return start * (sin((1.0 - progress) * angle) / sine) +
    end * (sin(progress * angle) / sine);
}

vec3 rotateAroundAxis(vec3 vector, vec3 axis, float angle) {
  float cosine = cos(angle);
  float sine = sin(angle);
  return vector * cosine + cross(axis, vector) * sine + axis * dot(axis, vector) * (1.0 - cosine);
}

vec3 interpolateGlobePosition(float progress) {
  int lastSample = u_sampleCount - 1;
  int lastSegment = lastSample - 1;
  float sampleIntervals = float(lastSample);
  float sampleProgress = progress * sampleIntervals;
  if (progress > 1.0) {
    vec3 previousPosition = getGlobeSample(lastSegment);
    vec3 endPosition = getGlobeSample(lastSample);
    float previousRadius = length(previousPosition);
    float endRadius = length(endPosition);
    vec3 previousDirection = safeNormalize(previousPosition);
    vec3 endDirection = safeNormalize(endPosition);
    vec3 axis = safeNormalize(cross(previousDirection, endDirection));
    float angle = acos(clamp(dot(previousDirection, endDirection), -1.0, 1.0));
    float extraIntervals = sampleProgress - sampleIntervals;
    float wrappedAngle = mod(angle * extraIntervals + 3.141592653589793, 6.283185307179586) -
      3.141592653589793;
    vec3 predictedDirection = rotateAroundAxis(endDirection, axis, wrappedAngle);
    float radius = max(
      earthSurfaceRadius(predictedDirection),
      endRadius + (endRadius - previousRadius) * min(extraIntervals, 1.0)
    );
    return predictedDirection * radius;
  }
  int segment = min(int(sampleProgress), lastSegment);
  float segmentProgress = sampleProgress - float(segment);
  vec3 start = getGlobeSample(segment);
  vec3 end = getGlobeSample(segment + 1);
  float startRadius = length(start);
  float endRadius = length(end);
  vec3 direction = sphericalInterpolate(start / startRadius, end / endRadius, segmentProgress);
  return direction * max(
    earthSurfaceRadius(direction),
    mix(startRadius, endRadius, segmentProgress)
  );
}

vec2 interpolateMapPosition(float progress) {
  int lastSample = u_sampleCount - 1;
  int lastSegment = lastSample - 1;
  float sampleIntervals = float(lastSample);
  float sampleProgress = progress * sampleIntervals;
  if (progress > 1.0) {
    vec2 extrapolatedPosition =
      getMapSample(lastSample) +
      (getMapSample(lastSample) - getMapSample(lastSegment)) *
      (sampleProgress - sampleIntervals);
    extrapolatedPosition.x = mod(extrapolatedPosition.x + PI, 2.0 * PI) - PI;
    return extrapolatedPosition;
  }
  int segment = min(int(sampleProgress), lastSegment);
  float segmentProgress = sampleProgress - float(segment);
  return mix(getMapSample(segment), getMapSample(segment + 1), segmentProgress);
}

void main() {
  v_opacity = a_opacity;
  v_isActive = a_state.z;
  v_isHovered = gl_VertexID == u_hoveredSatelliteIndex && a_state.x > 0.5 ? 1.0 : 0.0;
  bool hasPositionOverride = gl_VertexID == u_positionOverrideIndex;
  v_pointSize = max(a_state.y * u_pixelRatio, 1.0);
  v_renderedSize = v_pointSize +
    2.0 * (u_hoverRingGap + 1.5 * u_hoverRingWidth) * v_isHovered;
  if (a_state.w < 0.5 && !hasPositionOverride) {
    v_visible = 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 1.0;
    return;
  }

  if (u_isGlobe == 1) {
    vec3 worldPosition = hasPositionOverride
      ? u_positionOverride.xyz
      : interpolateGlobePosition(getSatelliteProgress());
    vec3 viewPosition = u_rotation * worldPosition;
    float projectedRadiusSquared = dot(viewPosition.xy, viewPosition.xy);
    float nearEarthSurfaceZ = sqrt(max(0.0, 1.0 - projectedRadiusSquared));
    bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
    bool inFrontOfEarth = viewPosition.z >= nearEarthSurfaceZ - 0.0001;
    v_visible = outsideEarthSilhouette || inFrontOfEarth ? 1.0 : 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(
      viewPosition.x * u_globeScale.x + u_centerOffset.x,
      viewPosition.y * u_globeScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  } else {
    vec2 mapPosition = hasPositionOverride
      ? vec2(u_positionOverride.w, u_positionOverrideMercatorY)
      : interpolateMapPosition(getSatelliteProgress());
    float relativeLongitude = mapPosition.x + u_wrapOffset - u_center.x;
    v_relativeLongitude = relativeLongitude;
    v_visible = abs(relativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    gl_Position = vec4(
      relativeLongitude * u_mapScale.x + u_centerOffset.x,
      (mapPosition.y - u_centerMercatorY) * u_mapScale.y + u_centerOffset.y,
      0.0,
      1.0
    );
  }

  gl_PointSize = v_renderedSize;
}
