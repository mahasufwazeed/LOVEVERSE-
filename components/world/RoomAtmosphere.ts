import * as T from 'three';

// Attach scenery to the window so resizing the room keeps the view aligned.
export function dressWindow(frame: T.Mesh, city: boolean) {
  const trim = new T.MeshLambertMaterial({ color: 0x7a403c });
  const warm = new T.MeshBasicMaterial({ color: 0xffe7ad });
  const cube = new T.BoxGeometry();
  const ball = new T.SphereGeometry(1, 12, 10);
  const put = (
    geometry: T.BufferGeometry,
    material: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number
  ) => {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    frame.add(m);
    return m;
  };
  put(cube, trim, 0, -0.68, 0.115, 2.32, 0.095, 0.32);
  for (const side of [-1, 1]) {
    put(cube, trim, side * 0.96, 0, 0.08, 0.08, 1.39, 0.09);
    for (let i = 0; i < 6; i++) {
      const panel = new T.MeshLambertMaterial({ color: i % 2 ? 0xb15466 : 0xd57a79 });
      put(ball, panel, side * (1.01 + i * 0.065), -0.18, 0.19, 0.064, 1.19, 0.077);
    }
    put(cube, warm, side * 1.18, -0.38, 0.27, 0.38, 0.052, 0.045);
  }
  put(cube, trim, 0, 0.74, 0.18, 2.94, 0.075, 0.09);
  put(cube, trim, 0, 0, 0.1, 0.04, 1.39, 0.07);
  put(cube, trim, 0, 0.33, 0.1, 2, 0.039, 0.07);
  if (city) {
    put(ball, warm, 0.56, 0.14, 0.054, 0.153, 0.153, 0.006);
    for (let j = 0; j < 16; j++) {
      const height = 0.15 + 0.33 * (0.5 + 0.5 * Math.sin(j * 8.32));
      const tower = new T.MeshBasicMaterial({ color: j % 2 ? 0x935472 : 0xb16574 });
      const x = (j - 7.5) * 0.115;
      put(cube, tower, x, -0.65 + height / 2, 0.06, 0.116, height, 0.01);
      for (let k = 0; k < 3; k++)
        if (k * 0.085 + 0.1 < height) put(cube, warm, x, -0.57 + k * 0.085, 0.071, 0.032, 0.041, 0.008);
    }
  }
}

export function addRoomLight(scene: T.Scene, avatars: T.Group[]) {
  scene.background = new T.Color(0xf1c9c0);
  scene.add(new T.HemisphereLight(0xffede8, 0xbc9bcc, 1.04));
  const rim = new T.DirectionalLight(0xffba73, 2.18);
  rim.position.set(-3, 4, -4);
  scene.add(rim);
  // Soft contact shadows stay on the floor as the characters move.
  const shadows = avatars.map(() => {
    const shadow = new T.Group();
    scene.add(shadow);
    for (let i = 1; i <= 6; i++) {
      const m = new T.Mesh(
        new T.CircleGeometry(1, 32),
        new T.MeshBasicMaterial({
          color: 0x351326,
          transparent: true,
          opacity: 0.06,
          depthWrite: false,
        })
      );
      m.rotation.x = -Math.PI / 2;
      m.scale.set(0.16 + i * 0.06, 0.09 + i * 0.039, 1);
      shadow.add(m);
    }
    return shadow;
  });
  return () =>
    avatars.forEach((a, i) => {
      shadows[i].position.set(a.position.x, 0.062, a.position.z);
      shadows[i].visible = a.position.y < 0.22;
    });
}

// A small procedural oak texture avoids network or asset-loading dependencies.
export function floorGrain() {
  const w = 512,
    pixels = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++)
    for (let x = 0; x < w; x++) {
      const board = Math.floor(y / 32);
      const seam = y % 32 === 0 || (x + board * 67) % 174 === 0;
      const grain = Math.sin(y * 4 + 0.6 * Math.sin(x / 16) + Math.sin(x / 53));
      const v = seam
        ? 153
        : 224 + grain * 9 + Math.sin(board * 5) * 10 + Math.sin(board + x * 0.013) * 6;
      const idx = (y * w + x) * 4;
      pixels[idx] = v;
      pixels[idx + 1] = v * 0.98;
      pixels[idx + 2] = v * 0.95;
      pixels[idx + 3] = 255;
    }
  const map = new T.DataTexture(pixels, w, w);
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}
