// Demo floor plan, Y up. Both Blender's editable scene and the live renderer
// start here; telemetry can override crane and shuttle positions at runtime.
const machine = (id, x, z, anchorY, parts) => ({id, x: x - 210, z: z - 194, anchorY, ...parts});
export const MACHINE_SPECS = [
  ...Array.from({length: 4}, (_, i) => machine(`STC-0${i+1}`, 62 + i * 76, 170 - i * 28, 107, {fork: true})),
  machine('RGV-01', 94, 251, 18),
  machine('RGV-02', 271, 251, 18),
  machine('PLC-01', 390, 58, 50),
  machine('PLC-02', 390, 123, 50),
  machine('GTR-01', 211.5, 291, 46),
  machine('CNV-01', 62, 335.5, 21, {belt: true, length: 100}),
  machine('CNV-02', 164, 335.5, 21, {belt: true, length: 94}),
  machine('CNV-03', 265, 335.5, 21, {belt: true, length: 94}),
  machine('CNV-04', 362.5, 335.5, 21, {belt: true, length: 89}),
  machine('BAR-01', 112.5, 336, 52),
];
