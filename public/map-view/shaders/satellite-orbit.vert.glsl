#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_startEci;
layout(location = 1) in vec2 a_startMap;
layout(location = 2) in vec3 a_endEci;
layout(location = 3) in vec2 a_endMap;
layout(location = 4) in float a_endpoint;
layout(location = 5) in float a_side;
layout(location = 6) in float a_pathProgress;

uniform int u_isGlobe;
uniform float u_globeGmst;
uniform mat3 u_rotation;
uniform vec2 u_globeScale;
uniform vec2 u_mapScale;
uniform vec2 u_center;
uniform vec2 u_centerOffset;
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
out vec3 v_globeViewPosition;

const float PI = 3.1415926535897932384626433832795;

void main() {
  vec4 startClip;
  vec4 endClip;
  vec3 startView = vec3(0.0);
  vec3 endView = vec3(0.0);
  float startVisible = 1.0;
  float endVisible = 1.0;
  float startRelativeLongitude = 0.0;
  float endRelativeLongitude = 0.0;

  if (u_isGlobe == 1) {
    float sinGmst = sin(u_globeGmst);
    float cosGmst = cos(u_globeGmst);
    vec3 startGlobe = vec3(
      -a_startEci.x * sinGmst + a_startEci.y * cosGmst,
      a_startEci.z,
      a_startEci.x * cosGmst + a_startEci.y * sinGmst
    );
    vec3 endGlobe = vec3(
      -a_endEci.x * sinGmst + a_endEci.y * cosGmst,
      a_endEci.z,
      a_endEci.x * cosGmst + a_endEci.y * sinGmst
    );
    startView = u_rotation * startGlobe;
    endView = u_rotation * endGlobe;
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
  clipPosition.xy += u_centerOffset;

  gl_Position = clipPosition;
  float visibleSegment = u_revealProgress > segmentStartProgress ? 1.0 : 0.0;
  float visibleEndVisibility = mix(startVisible, endVisible, visibleEndFraction);
  float segmentVisibility = u_isGlobe == 1
    ? 1.0
    : mix(startVisible, visibleEndVisibility, visibleEndpoint);
  v_visible = segmentVisibility * visibleSegment;
  v_relativeLongitude = mix(
    startRelativeLongitude,
    mix(startRelativeLongitude, endRelativeLongitude, visibleEndFraction),
    visibleEndpoint
  );
  v_globeViewPosition = mix(
    startView,
    mix(startView, endView, visibleEndFraction),
    visibleEndpoint
  );
  v_side = a_side;
  v_pathProgress = mix(
    segmentStartProgress,
    segmentStartProgress + visibleEndFraction * u_segmentProgressStep,
    visibleEndpoint
  );
}
