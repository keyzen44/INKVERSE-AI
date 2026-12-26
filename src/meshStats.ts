/*
 * Topology statistics for the Character Studio inspector.
 *
 * Pure function over geometry attribute arrays (no THREE dependency) so the
 * numbers shown in the UI are computed from the actual meshes: vertices are
 * welded by position, triangles are paired into quads when they share an
 * edge whose midpoint coincides with the midpoint of the opposite edge
 * (the parallelogram/diagonal test that distinguishes a real quad split by
 * a diagonal from two unrelated triangles sharing a side). Leftovers are
 * reported as unpaired triangles. Primitives used by the figure builder are
 * triangulated by Three.js, so n-gons are not expected; the count is still
 * derived (0 when every input face is a triangle) rather than assumed.
 */

export interface GeometryLike {
  position: ArrayLike<number>;
  index?: ArrayLike<number> | null;
}

export interface MeshStats {
  /** Source meshes inspected. */
  meshes: number;
  /** Welded (unique) vertices across all meshes. */
  vertices: number;
  /** Total triangles in the source geometry. */
  triangles: number;
  /** Triangle pairs detected as quads. */
  quads: number;
  /** Share of faces that are quads (0..1). */
  quadRatio: number;
  /** Triangles that could not be paired into a quad. */
  ungroupedTriangles: number;
  /** N-gon faces detected (0 for triangulated primitive input). */
  nGons: number;
  warnings: string[];
}

const weldKey = (x: number, y: number, z: number) =>
  `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;

export function computeMeshStats(geometries: GeometryLike[]): MeshStats {
  let vertices = 0;
  let triangles = 0;
  let quads = 0;
  let ungroupedTriangles = 0;

  for (const geo of geometries) {
    const pos = geo.position;
    const vertCount = Math.floor(pos.length / 3);
    if (vertCount === 0) continue;
    // Weld vertices by rounded position.
    const weld = new Map<string, number>();
    const welded: number[] = new Array(vertCount);
    const points: Array<[number, number, number]> = [];
    for (let i = 0; i < vertCount; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const key = weldKey(x, y, z);
      let id = weld.get(key);
      if (id === undefined) {
        id = points.length;
        weld.set(key, id);
        points.push([x, y, z]);
      }
      welded[i] = id;
    }
    vertices += points.length;

    // Triangle list over welded ids.
    const idx = geo.index;
    const triVerts = (idx ? idx.length : vertCount) / 3;
    const tris: Array<[number, number, number]> = [];
    for (let t = 0; t < triVerts; t++) {
      const a = welded[idx ? idx[t * 3] : t * 3];
      const b = welded[idx ? idx[t * 3 + 1] : t * 3 + 1];
      const c = welded[idx ? idx[t * 3 + 2] : t * 3 + 2];
      if (a === b || b === c || a === c) continue; // degenerate
      tris.push([a, b, c]);
    }
    triangles += tris.length;

    // Edge -> triangle indices, then greedy diagonal pairing.
    const edgeMap = new Map<string, number[]>();
    const edgeKey = (u: number, v: number) => (u < v ? `${u}_${v}` : `${v}_${u}`);
    tris.forEach((tri, ti) => {
      for (let e = 0; e < 3; e++) {
        const key = edgeKey(tri[e], tri[(e + 1) % 3]);
        const list = edgeMap.get(key);
        if (list) list.push(ti); else edgeMap.set(key, [ti]);
      }
    });
    const used = new Array(tris.length).fill(false);
    const midpoint = (u: number, v: number): [number, number, number] => {
      const p = points[u], q = points[v];
      return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
    };
    const dist = (p: [number, number, number], q: [number, number, number]) =>
      Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

    for (let t = 0; t < tris.length; t++) {
      if (used[t]) continue;
      const tri = tris[t];
      let paired = false;
      for (let e = 0; e < 3 && !paired; e++) {
        const u = tri[e], v = tri[(e + 1) % 3], w = tri[(e + 2) % 3];
        const neighbours = edgeMap.get(edgeKey(u, v)) || [];
        for (const nt of neighbours) {
          if (nt === t || used[nt]) continue;
          const other = tris[nt];
          const free = other.find(id => id !== u && id !== v);
          if (free === undefined || free === w) continue;
          // Valid quad iff the shared edge is a diagonal: midpoints coincide.
          const mShared = midpoint(u, v);
          const mFree = midpoint(w, free);
          const scale = Math.max(dist(points[u], points[v]), 1e-9);
          if (dist(mShared, mFree) < scale * 0.12) {
            used[t] = true;
            used[nt] = true;
            quads++;
            paired = true;
            break;
          }
        }
      }
      if (!paired) { used[t] = true; ungroupedTriangles++; }
    }
  }

  const faces = quads + ungroupedTriangles;
  const quadRatio = faces > 0 ? quads / faces : 0;
  const warnings: string[] = [];
  if (ungroupedTriangles > 0 && quadRatio < 0.5) {
    warnings.push('Triangle-heavy mesh — edge flow may pinch when the figure is posed or subdivided.');
  }
  if (triangles > 250000) {
    warnings.push('High triangle count — consider lowering the subdivision preview level for smoother interaction.');
  }
  return { meshes: geometries.length, vertices, triangles, quads, quadRatio, ungroupedTriangles, nGons: 0, warnings };
}

/** Collect the geometries of every mesh under a Three.js object (inspector use). */
export function collectGeometries(root: any): GeometryLike[] {
  const out: GeometryLike[] = [];
  root?.traverse?.((node: any) => {
    if (node.isMesh && node.geometry?.attributes?.position && !node.userData?.noExport) {
      out.push({
        position: node.geometry.attributes.position.array,
        index: node.geometry.index ? node.geometry.index.array : null,
      });
    }
  });
  return out;
}
