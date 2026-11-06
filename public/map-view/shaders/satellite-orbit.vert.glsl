#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_startGlobe;
layout(location = 1) in vec2 a_startMap;
layout(location = 2) in vec3 a_endGlobe;
layout(location = 3) in vec2 a_endMap;
layout(location = 4) in float a_endpoint;
layout(location = 5) in float a_side;
layout(location = 6) in float a_pathProgress;

uniform int u_isGlobe;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform float u_wrapOffset;
uniform vec2 u_viewportSize;
uniform float u_lineWidth;
uniform float u_revealProgress;
uniform float u_segmentProgressStep;

out float v_visible;
out float v_relativeLongitude;
out float v_side;
out float v_pathProgress;

const float PI = 3.1415926535897932384626433832795;

float globePointVisibility(vec3 viewPosition) {
  float projectedRadiusSquared = dot(viewPosition.xy, viewPosition.xy);
  bool outsideEarthSilhouette = projectedRadiusSquared > 1.0;
  bool inFrontOfEarth =
    viewPosition.z >= sqrt(max(0.0, 1.0 - projectedRadiusSquared)) - 0.0001;
  return outsideEarthSilhouette || inFrontOfEarth ? 1.0 : 0.0;
}

void main() {
  vec4 startClip;
  vec4 endClip;
  float startVisible = 1.0;
  float endVisible = 1.0;
  float startRelativeLongitude = 0.0;
  float endRelativeLongitude = 0.0;

  if (u_isGlobe == 1) {
    vec3 startView = u_rotation * a_startGlobe;
    vec3 endView = u_rotation * a_endGlobe;
    startVisible = globePointVisibility(startView);
    endVisible = globePointVisibility(endView);
    startClip = vec4(startView.x * u_globeScale.x, startView.y * u_globeScale.y, 0.0, 1.0);
    endClip = vec4(endView.x * u_globeScale.x, endView.y * u_globeScale.y, 0.0, 1.0);
  } else {
    startRelativeLongitude = a_startMap.x + u_wrapOffset - u_center.x;
    endRelativeLongitude = a_endMap.x + u_wrapOffset - u_center.x;
    startVisible = abs(startRelativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    endVisible = abs(endRelativeLongitude) <= PI + 0.000001 ? 1.0 : 0.0;
    startClip = vec4(
      startRelativeLongitude * u_mapScale.x,
      (a_startMap.y - u_centerMercatorY) * u_mapScale.y,
      0.0,
      1.0
    );
    endClip = vec4(
      endRelativeLongitude * u_mapScale.x,
      (a_endMap.y - u_centerMercatorY) * u_mapScale.y,
      0.0,
      1.0
    );
  }

  float endpoint = clamp(a_endpoint, 0.0, 1.0);
  float segmentStartProgress = a_pathProgress - endpoint * u_segmentProgressStep;
  float visibleEndFraction = clamp(
    (u_revealProgress - segmentStartProgress) / u_segmentProgressStep,
    0.0,
    1.0
  );
  float visibleEndpoint = min(endpoint, visibleEndFraction);
  vec4 visibleEndClip = mix(startClip, endClip, visibleEndFraction);
  vec4 clipPosition = mix(startClip, visibleEndClip, visibleEndpoint);
  vec2 directionPixels = (visibleEndClip.xy - startClip.xy) * u_viewportSize * 0.5;
  float directionLength = length(directionPixels);
  vec2 perpendicular = directionLength > 0.0001
    ? vec2(-directionPixels.y, directionPixels.x) / directionLength
    : vec2(0.0, 1.0);
  clipPosition.xy += perpendicular * a_side * u_lineWidth / u_viewportSize;

  gl_Position = clipPosition;
  float visibleSegment = u_revealProgress > segmentStartProgress ? 1.0 : 0.0;
  float visibleEndVisibility = mix(startVisible, endVisible, visibleEndFraction);
  v_visible = mix(startVisible, visibleEndVisibility, visibleEndpoint) * visibleSegment;
  v_relativeLongitude = mix(
    startRelativeLongitude,
    mix(startRelativeLongitude, endRelativeLongitude, visibleEndFraction),
    visibleEndpoint
  );
  v_side = a_side;
  v_pathProgress = mix(
    segmentStartProgress,
    segmentStartProgress + visibleEndFraction * u_segmentProgressStep,
    visibleEndpoint
  );
}
