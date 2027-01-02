// Bake the fixed, non-indexed warehouse geometry once, not on the UI thread.
// Output is one visibility byte per vertex in buildEnvironment() mesh order.
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Vector3} from '../internal/web/static/three.min.js';
import {buildEnvironment} from '../internal/web/static/warehouse.js';

const radius = 6;
const pi = Math.PI;
// A cell is one radius wide. 1024 cells per axis easily cover the hall.
const key = (x,y,z) => x + 1024 * (y + 1024 * z);
const cell = x => Math.floor(x / radius);

export function bakeOcclusion(meshes) {
  const patches = new Map();
  const surfaces = meshes.filter(m => !m.material.name.startsWith('foundation-'));
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const ab = new Vector3(), ac = new Vector3(), p = new Vector3(), n = new Vector3();
  let vertices = 0;
  for (const mesh of surfaces) {
    mesh.updateMatrix();
    const {position} = mesh.geometry.attributes;
    vertices += position.count;
    for (let i = 0; i < position.count; i += 3) {
      a.fromBufferAttribute(position, i).applyMatrix4(mesh.matrix);
      b.fromBufferAttribute(position, i+1).applyMatrix4(mesh.matrix);
      c.fromBufferAttribute(position, i+2).applyMatrix4(mesh.matrix);
      n.crossVectors(ab.subVectors(b,a), ac.subVectors(c,a));
      const area = n.length() * .5;
      if (area < .8) continue;
      const count = Math.ceil(area / 9);
      n.normalize();
      for (let j = 0; j < count; ++j) {
        // Distribute samples over the face using a folded golden-ratio sequence.
        let u = count === 1 ? 1/3 : (j + .5) / count;
        let v = count === 1 ? 1/3 : (j * .61803398875 + .5) % 1;
        if (u + v > 1) { u = 1-u; v = 1-v; }
        p.copy(a).addScaledVector(ab,u).addScaledVector(ac,v).addScaledVector(n,-.15);
        const k = key(cell(p.x),cell(p.y),cell(p.z));
        if (!patches.has(k)) patches.set(k, []);
        const weight = area / count;
        patches.get(k).push(p.x,p.y,p.z,n.x*weight,n.y*weight,n.z*weight);
      }
    }
  }

  function visibility() {
    // Approximate a continuous floor; downward normals lose more sky.
    let blocked = Math.max(0, 1 - p.y/radius) * (1-n.y) * .5;
    const cx = cell(p.x), cy = cell(p.y), cz = cell(p.z);
    for (let z = cz-1; z <= cz+1; ++z) for (let y = cy-1; y <= cy+1; ++y) {
      for (let x = cx-1; x <= cx+1; ++x) {
        const samples = patches.get(key(x,y,z));
        if (!samples) continue;
        for (let i = 0; i < samples.length; i += 6) {
          const dx = samples[i]-p.x, dy = samples[i+1]-p.y, dz = samples[i+2]-p.z;
          const d2 = dx*dx + dy*dy + dz*dz;
          if (d2 >= radius*radius) continue;
          const incoming = n.x*dx + n.y*dy + n.z*dz;
          const outgoing = -(samples[i+3]*dx + samples[i+4]*dy + samples[i+5]*dz);
          if (incoming <= 0 || outgoing <= 0) continue;
          // Area-weighted hemisphere form factor, softened at touching edges.
          blocked += incoming * outgoing * (1 - d2/(radius*radius)) / (pi*d2*(d2+.25));
        }
      }
    }
    return Math.round(255 * (1 - .52 * Math.min(1, blocked)));
  }

  const values = new Uint8Array(vertices);
  let offset = 0;
  for (const mesh of surfaces) {
    const {position,normal} = mesh.geometry.attributes;
    for (let i = 0; i < position.count; ++i) {
      p.fromBufferAttribute(position,i).applyMatrix4(mesh.matrix);
      n.fromBufferAttribute(normal,i).transformDirection(mesh.matrix);
      values[offset++] = visibility();
    }
  }
  return values;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const values = bakeOcclusion(buildEnvironment().children);
  writeFileSync(new URL('../internal/web/static/rack-occlusion.bin', import.meta.url), values);
}
