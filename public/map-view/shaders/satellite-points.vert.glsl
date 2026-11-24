#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec4 a_sample0;
layout(location = 1) in vec4 a_sample1;
layout(location = 2) in vec4 a_sample2;
layout(location = 3) in vec4 a_sample3;
layout(location = 4) in vec4 a_sample4;
layout(location = 5) in vec4 a_sample5;
layout(location = 6) in vec4 a_sample6;
layout(location = 7) in vec4 a_sample7;
layout(location = 8) in vec4 a_sample8;
layout(location = 9) in vec4 a_sample9;
layout(location = 10) in vec4 a_mercatorY0;
layout(location = 11) in vec4 a_mercatorY1;
layout(location = 12) in vec2 a_mercatorY2;
layout(location = 13) in vec4 a_state;
layout(location = 14) in float a_opacity;

uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform float u_progress;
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
const float SAMPLE_INTERVALS = 9.0;
const int LAST_SAMPLE = 9;
const int LAST_SEGMENT = 8;

vec4 getPositionSample(int index) {
  if (index == 0) return a_sample0;
  if (index == 1) return a_sample1;
  if (index == 2) return a_sample2;
  if (index == 3) return a_sample3;
  if (index == 4) return a_sample4;
  if (index == 5) return a_sample5;
  if (index == 6) return a_sample6;
  if (index == 7) return a_sample7;
  if (index == 8) return a_sample8;
  return a_sample9;
}

vec3 getGlobeSample(int index) {
  return getPositionSample(index).xyz;
}

float getMercatorYSample(int index) {
  if (index < 4) return a_mercatorY0[index];
  if (index < 8) return a_mercatorY1[index - 4];
  return a_mercatorY2[index - 8];
}

vec2 getMapSample(int index) {
  return vec2(getPositionSample(index).w, getMercatorYSample(index));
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
  float sampleProgress = progress * SAMPLE_INTERVALS;
  if (progress > 1.0) {
    vec3 previousPosition = getGlobeSample(LAST_SEGMENT);
    vec3 endPosition = getGlobeSample(LAST_SAMPLE);
    float previousRadius = length(previousPosition);
    float endRadius = length(endPosition);
    vec3 previousDirection = safeNormalize(previousPosition);
    vec3 endDirection = safeNormalize(endPosition);
    vec3 axis = safeNormalize(cross(previousDirection, endDirection));
    float angle = acos(clamp(dot(previousDirection, endDirection), -1.0, 1.0));
    float extraIntervals = sampleProgress - SAMPLE_INTERVALS;
    float wrappedAngle = mod(angle * extraIntervals + 3.141592653589793, 6.283185307179586) -
      3.141592653589793;
    vec3 predictedDirection = rotateAroundAxis(endDirection, axis, wrappedAngle);
    float radius = max(
      earthSurfaceRadius(predictedDirection),
      endRadius + (endRadius - previousRadius) * min(extraIntervals, 1.0)
    );
    return predictedDirection * radius;
  }
  int segment = min(int(sampleProgress), LAST_SEGMENT);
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
  float sampleProgress = progress * SAMPLE_INTERVALS;
  if (progress > 1.0) {
    vec2 extrapolatedPosition =
      getMapSample(LAST_SAMPLE) +
      (getMapSample(LAST_SAMPLE) - getMapSample(LAST_SEGMENT)) *
      (sampleProgress - SAMPLE_INTERVALS);
    extrapolatedPosition.x = mod(extrapolatedPosition.x + PI, 2.0 * PI) - PI;
    return extrapolatedPosition;
  }
  int segment = min(int(sampleProgress), LAST_SEGMENT);
  float segmentProgress = sampleProgress - float(segment);
  return mix(getMapSample(segment), getMapSample(segment + 1), segmentProgress);
}

void main() {
  v_opacity = a_opacity;
  v_isActive = a_state.z;
  v_isHovered = gl_VertexID == u_hoveredSatelliteIndex && a_state.x > 0.5 ? 1.0 : 0.0;
  v_pointSize = max(a_state.y * u_pixelRatio, 1.0);
  v_renderedSize = v_pointSize +
    2.0 * (u_hoverRingGap + 1.5 * u_hoverRingWidth) * v_isHovered;
  if (a_state.w < 0.5) {
    v_visible = 0.0;
    v_relativeLongitude = 0.0;
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    gl_PointSize = 1.0;
    return;
  }

  if (u_isGlobe == 1) {
    vec3 worldPosition = interpolateGlobePosition(u_progress);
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
    vec2 mapPosition = interpolateMapPosition(u_progress);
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
