#version 300 es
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
}
