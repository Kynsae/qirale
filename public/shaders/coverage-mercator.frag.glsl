#version 300 es
precision highp float;

uniform vec2 u_mapScale;
uniform vec2 u_centerOffset;
uniform vec2 u_center;
uniform float u_centerMercatorY;
uniform vec2 u_viewportSize;
uniform vec3 u_centerDirection;
uniform vec3 u_segmentEndDirection;
uniform float u_startRadiusKm;
uniform float u_endRadiusKm;
uniform float u_startInnerRadiusKm;
uniform float u_endInnerRadiusKm;
uniform vec4 u_color;
uniform float u_strokeOpacity;
uniform float u_strokeWidthPixels;
uniform float u_transitionOpacity;
out vec4 outColor;

const float PI = 3.1415926535897932384626433832795;
const float EARTH_MEAN_RADIUS_KM = 6371.0088;

float roundConeDistance(vec3 point, vec3 startCenter, vec3 endCenter, float startRadius, float endRadius) {
  vec3 ba = endCenter - startCenter;
  float baLengthSquared = dot(ba, ba);
  float radiusDifference = startRadius - endRadius;
  if (baLengthSquared <= 0.000001) {
    return length(point - startCenter) - max(startRadius, endRadius);
  }
  if (baLengthSquared <= radiusDifference * radiusDifference) {
    return startRadius >= endRadius
      ? length(point - startCenter) - startRadius
      : length(point - endCenter) - endRadius;
  }

  float coneSlopeSquared = baLengthSquared - radiusDifference * radiusDifference;
  float inverseLengthSquared = 1.0 / baLengthSquared;
  vec3 pa = point - startCenter;
  float y = dot(pa, ba);
  float z = y - baLengthSquared;
  vec3 x = pa * baLengthSquared - ba * y;
  float xSquared = dot(x, x);
  float ySquared = y * y * baLengthSquared;
  float zSquared = z * z * baLengthSquared;
  float tangentTest = sign(radiusDifference) * radiusDifference * radiusDifference * xSquared;

  if (sign(z) * coneSlopeSquared * zSquared > tangentTest) {
    return sqrt(xSquared + zSquared) * inverseLengthSquared - endRadius;
  }
  if (sign(y) * coneSlopeSquared * ySquared < tangentTest) {
    return sqrt(xSquared + ySquared) * inverseLengthSquared - startRadius;
  }
  return (
    sqrt(max(xSquared * coneSlopeSquared * inverseLengthSquared, 0.0)) + y * radiusDifference
  ) * inverseLengthSquared - startRadius;
}

void main() {
  vec2 clipPosition = (gl_FragCoord.xy / u_viewportSize) * 2.0 - 1.0;
  float relativeLongitude = (clipPosition.x - u_centerOffset.x) / u_mapScale.x;

  float mercatorY =
    (clipPosition.y - u_centerOffset.y) / u_mapScale.y + u_centerMercatorY;
  if (abs(mercatorY) > PI + 0.000001) discard;
  float latitude = 2.0 * atan(exp(mercatorY)) - PI / 2.0;
  float longitude = relativeLongitude + u_center.x;
  vec3 surfacePosition = vec3(
    cos(latitude) * sin(longitude),
    sin(latitude),
    cos(latitude) * cos(longitude)
  );
  vec3 earthSurfacePosition = surfacePosition * EARTH_MEAN_RADIUS_KM;
  vec3 startCenter = u_centerDirection * EARTH_MEAN_RADIUS_KM;
  vec3 endCenter = u_segmentEndDirection * EARTH_MEAN_RADIUS_KM;
  float signedDistance = roundConeDistance(
    earthSurfacePosition,
    startCenter,
    endCenter,
    u_startRadiusKm,
    u_endRadiusKm
  );
  float innerSignedDistance = signedDistance;
  if (
    u_startInnerRadiusKm != u_startRadiusKm ||
    u_endInnerRadiusKm != u_endRadiusKm
  ) {
    innerSignedDistance = roundConeDistance(
      earthSurfacePosition,
      startCenter,
      endCenter,
      u_startInnerRadiusKm,
      u_endInnerRadiusKm
    );
  }
  float edgeWidth = max(fwidth(signedDistance), 0.001);
  float fillCoverage = 1.0 - smoothstep(-edgeWidth, edgeWidth, signedDistance);
  float strokeHalfWidth = edgeWidth * u_strokeWidthPixels * 0.5;
  float boundaryStrokeCoverage = 1.0 - smoothstep(
    strokeHalfWidth,
    strokeHalfWidth + edgeWidth,
    abs(signedDistance)
  );
  float innerStrokeCoverage = 1.0 - smoothstep(
    strokeHalfWidth,
    strokeHalfWidth + edgeWidth,
    abs(innerSignedDistance)
  );
  float strokeCoverage = max(boundaryStrokeCoverage, innerStrokeCoverage);
  float opacity = max(u_color.a * fillCoverage, u_strokeOpacity * strokeCoverage)
    * u_transitionOpacity;
  if (opacity <= 0.0) discard;
  outColor = vec4(u_color.rgb, opacity);
}
