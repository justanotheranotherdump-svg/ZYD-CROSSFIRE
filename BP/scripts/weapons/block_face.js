// ZYD Crossfire - exact collision distance from a raycast block face.
//
// BlockRaycastHit.face identifies the surface normal. For full-cube blocks,
// the surface plane is an exact integer block boundary, so calculate the
// fractional distance from that plane instead of relying on the legacy
// raycast's quantized faceLocation distance. For partial vanilla shapes, keep
// an interior faceLocation coordinate (for example, a slab top at Y=0.5).

const FACE_PLANES = {
  up:    { axis: "y", edge: 1, normal: { x: 0, y: 1, z: 0 } },
  down:  { axis: "y", edge: 0, normal: { x: 0, y: -1, z: 0 } },
  north: { axis: "z", edge: 0, normal: { x: 0, y: 0, z: -1 } },
  south: { axis: "z", edge: 1, normal: { x: 0, y: 0, z: 1 } },
  east:  { axis: "x", edge: 1, normal: { x: 1, y: 0, z: 0 } },
  west:  { axis: "x", edge: 0, normal: { x: -1, y: 0, z: 0 } },
};

const TANGENT_AXES = {
  x: ["y", "z"],
  y: ["x", "z"],
  z: ["x", "y"],
};

const EPSILON = 0.001;

/**
 * Reconstruct a hit using the block face plane and integer block coordinates.
 * `undefined` means the face is unknown, parallel to the ray, or inconsistent.
 *
 * @param {{block:{location:{x:number,y:number,z:number}},face:string,faceLocation?:{x:number,y:number,z:number}}} hit
 * @param {{x:number,y:number,z:number}} origin
 * @param {{x:number,y:number,z:number}} direction - normalized ray direction
 * @returns {{distance:number,normal:{x:number,y:number,z:number}}|undefined}
 */
export function distanceFromBlockFace(hit, origin, direction) {
  const faceName = String(hit?.face ?? "").toLowerCase();
  const definition = FACE_PLANES[faceName];
  const blockLocation = hit?.block?.location;
  if (!definition || !blockLocation) return undefined;

  const { axis, edge, normal } = definition;
  const axisDirection = direction?.[axis];
  if (!Number.isFinite(axisDirection) || Math.abs(axisDirection) < 1e-9) return undefined;

  // Full cubes use an exact 0 or 1 boundary. A fractional coordinate on the
  // face's normal axis indicates a partial collision surface, such as a slab.
  let localPlane = edge;
  const reported = hit.faceLocation?.[axis];
  if (Number.isFinite(reported) && reported > 0.02 && reported < 0.98) {
    localPlane = reported;
  }

  const plane = blockLocation[axis] + localPlane;
  const distance = (plane - origin[axis]) / axisDirection;
  if (!Number.isFinite(distance) || distance < -EPSILON) return undefined;

  // Validate that the ray actually crosses the reported block face, not its
  // infinite plane outside the block's other two dimensions.
  const safeDistance = Math.max(0, distance);
  const point = {
    x: origin.x + direction.x * safeDistance,
    y: origin.y + direction.y * safeDistance,
    z: origin.z + direction.z * safeDistance,
  };

  for (const tangentAxis of TANGENT_AXES[axis]) {
    const local = point[tangentAxis] - blockLocation[tangentAxis];
    if (local < -0.025 || local > 1.025) return undefined;
  }

  // A hit face must oppose the incoming ray. This guards against accidentally
  // reflecting a grenade that is already travelling away from a surface.
  const incidence =
    direction.x * normal.x +
    direction.y * normal.y +
    direction.z * normal.z;
  if (incidence >= -1e-8) return undefined;

  return { distance: safeDistance, normal };
}
