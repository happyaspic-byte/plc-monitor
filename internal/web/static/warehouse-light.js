import * as THREE from './three.min.js';

// Local CC0 derivatives (https://polyhaven.com/license). No runtime CDN.
// polyhaven.com/a/industrial_workshop_foundry — white balanced, lamps capped
// at 36 in linear RGB, rotated 180° to face the cutaway's high rear windows.
// polyhaven.com/a/concrete_floor_02 — neutral diffuse, GL normal and roughness.
// polyhaven.com/a/metal_plate — displacement in red, roughness in green.
const WIDTH = 512, HEIGHT = 256;

async function binary(name, signal) {
  const response = await fetch(`/${name}`, {signal});
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

async function probe(signal) {
  const buffer = await binary('workshop.rgb9e5', signal);
  if (buffer.byteLength !== WIDTH * HEIGHT * 4) throw new Error('HDRI: invalid pixel count');
  return new Uint32Array(buffer);
}

async function surface(name) {
  const image = new Image();
  image.src = `/${name}.webp`;
  await image.decode();
  return image;
}

export async function loadFinishes(signal) {
  function optional(error) {
    if (signal.aborted) throw error;
    console.warn('창고 기본 재질 사용', error);
    return null;
  }
  const [hdr, grain, normal, roughness, steel, occlusion] = await Promise.all([
    probe(signal).catch(optional), surface('concrete-grain').catch(optional),
    surface('concrete-normal').catch(optional), surface('concrete-roughness').catch(optional),
    surface('steel-finish').catch(optional), binary('rack-occlusion.bin', signal).catch(optional),
  ]);
  return {probe: hdr, grain, normal, roughness, steel, occlusion: occlusion && new Uint8Array(occlusion)};
}

// WebGL 2 natively samples the packed radiance. Prefilter once per context,
// not once per theme or frame. The background stays transparent for the UI.
export function workshopLight(renderer, pixels) {
  if (!pixels) return null;
  const source = new THREE.DataTexture(pixels, WIDTH, HEIGHT, THREE.RGBFormat, THREE.UnsignedInt5999Type);
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.minFilter = source.magFilter = THREE.LinearFilter;
  source.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromEquirectangular(source);
  } finally {
    pmrem.dispose();
    source.dispose();
  }
}
