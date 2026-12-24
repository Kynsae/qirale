#version 300 es
precision highp float;
const float STROKE_WIDTH = 1.725;
const float REAR_GUIDE_VERTICAL_OFFSET = 0.04;
layout(location = 0) in vec3 a_start;
in vec3 a_end;
in vec2 a_revealRange;
in float a_viewAligned;
in float a_opacity;
uniform vec3 u_center;
uniform vec3 u_anchor;
uniform vec2 u_screenCenter;
uniform float u_scale;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_distance;
uniform float u_aspect;
uniform float u_zoom;
uniform vec2 u_viewport;
uniform float u_pixelRatio;
out float v_alongPixels;
out float v_sidePixels;
out float v_segmentLength;
out float v_revealPosition;
flat out float v_halfWidth;
flat out float v_opacity;

mat3 rotationX(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
}

mat3 rotationY(float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
}

vec3 transformPoint(vec3 point, mat3 rotation) {
  vec3 position = rotation * ((point - u_center) * u_scale);
  position.z -= u_distance;
  return position;
}

vec4 projectPoint(vec3 position) {
  float nearPlane = 0.01;
  float farPlane = 100.0;
  float fit = min(u_aspect, 1.0);
  float halfHeight = __BASE_ORTHOGRAPHIC_HALF_HEIGHT__ * u_zoom;
  return vec4(
    position.x * fit / (halfHeight * u_aspect),
    position.y * fit / halfHeight,
    (-2.0 * position.z - (farPlane + nearPlane)) / (farPlane - nearPlane),
    1.0
  );
}

void main() {
  mat3 cameraRotation = rotationX(-u_pitch) * rotationY(-u_yaw);
  mat3 alignment = rotationY(u_yaw * a_viewAligned);
  vec3 start = u_anchor + alignment * (a_start - u_anchor);
  vec3 end = u_anchor + alignment * (a_end - u_anchor);
  vec4 startClip = projectPoint(transformPoint(start, cameraRotation));
  vec4 endClip = projectPoint(transformPoint(end, cameraRotation));
  vec4 anchorClip = projectPoint(transformPoint(u_anchor, cameraRotation));
  vec2 anchorNdc = anchorClip.xy / anchorClip.w;
  vec2 startNdc = u_screenCenter + startClip.xy / startClip.w - anchorNdc;
  vec2 endNdc = u_screenCenter + endClip.xy / endClip.w - anchorNdc;
  float rearOffset = REAR_GUIDE_VERTICAL_OFFSET * min(u_aspect, 1.0) * a_viewAligned;
  startNdc.y -= rearOffset;
  endNdc.y -= rearOffset;

  vec2 deltaPixels = (endNdc - startNdc) * u_viewport * 0.5;
  float segmentLength = max(length(deltaPixels), 0.001);
  vec2 tangentPixels = deltaPixels / segmentLength;
  vec2 perpendicularPixels = vec2(-tangentPixels.y, tangentPixels.x);
  float halfWidth = STROKE_WIDTH * u_pixelRatio * 0.5;
  float along = (gl_VertexID == 1 || gl_VertexID == 3) ? 1.0 : 0.0;
  float side = gl_VertexID < 2 ? -1.0 : 1.0;
  vec4 clipPosition = mix(startClip, endClip, along);
  float capLength = halfWidth;
  vec2 capExtension = tangentPixels * (along == 0.0 ? -capLength : capLength);
  vec2 strokeOffset = (capExtension + perpendicularPixels * side * halfWidth) * 2.0 / u_viewport;
  clipPosition.xy = (mix(startNdc, endNdc, along) + strokeOffset) * clipPosition.w;
  gl_Position = clipPosition;
  v_halfWidth = halfWidth;
  v_alongPixels = along * segmentLength + (along == 0.0 ? -capLength : capLength);
  v_sidePixels = side * halfWidth;
  v_segmentLength = segmentLength;
  v_revealPosition = mix(a_revealRange.x, a_revealRange.y, along);
  v_opacity = a_opacity;
}
