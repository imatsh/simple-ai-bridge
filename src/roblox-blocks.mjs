// Standard Roblox parts, materials, and colours for builds and the !menu catalog.
// What this file does: lists the built-in shapes and materials, and says which ones a kids profile may use.
// What it never does: no network calls, no telemetry, no npm packages, no scripts.
export const ROBLOX_SHAPES = ['Block', 'Ball', 'Cylinder', 'Wedge', 'CornerWedge'];

export const ROBLOX_MATERIALS = [
  'Plastic', 'SmoothPlastic', 'Wood', 'WoodPlanks', 'Slate', 'Concrete', 'Metal', 'CorrodedMetal', 'DiamondPlate', 'Foil',
  'Grass', 'Ice', 'Brick', 'Sand', 'Fabric', 'Granite', 'Marble', 'Pebble', 'Cobblestone', 'Neon', 'Glass', 'ForceField',
  'Asphalt', 'Basalt', 'CrackedLava', 'Glacier', 'Ground', 'LeafyGrass', 'Limestone', 'Mud', 'Pavement', 'Rock', 'Salt',
  'Sandstone', 'Snow',
];

export const ROBLOX_COLORS = [
  'White', 'Light grey', 'Grey', 'Black', 'Brown', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Pink',
];

/** Kids profiles stay on ordinary building materials. */
export const KIDS_ROBLOX_MATERIALS = new Set([
  'Plastic', 'SmoothPlastic', 'Wood', 'WoodPlanks', 'Slate', 'Concrete', 'Grass', 'Ice', 'Brick', 'Sand', 'Fabric',
  'Granite', 'Marble', 'Pebble', 'Cobblestone', 'Glass', 'Ground', 'LeafyGrass', 'Limestone', 'Mud', 'Pavement', 'Rock',
  'Salt', 'Sandstone', 'Snow', 'Glacier',
]);

const UNSAFE = /loadstring|getfenv|setfenv|\brequire\s*\(|HttpService|InsertService|getrenv|getgenv/i;

export function robloxUnsafe(text) {
  return UNSAFE.test(String(text || ''));
}

/** Kids use the kids material list. An adult profile may use every standard material. Kids cannot add scripts. */
export function robloxPartOk({ shape = 'Block', material = 'Plastic', script = '' } = {}, { kids = true } = {}) {
  if (robloxUnsafe(script) || robloxUnsafe(shape) || robloxUnsafe(material)) return false;
  if (kids && String(script || '').trim()) return false;
  if (!ROBLOX_SHAPES.includes(shape)) return false;
  if (!ROBLOX_MATERIALS.includes(material)) return false;
  if (kids && !KIDS_ROBLOX_MATERIALS.has(material)) return false;
  return true;
}

export function robloxCatalog({ kids = true } = {}) {
  const materials = kids ? ROBLOX_MATERIALS.filter((m) => KIDS_ROBLOX_MATERIALS.has(m)) : ROBLOX_MATERIALS.slice();
  return { shapes: ROBLOX_SHAPES.slice(), materials, colors: ROBLOX_COLORS.slice(), fullMaterials: ROBLOX_MATERIALS.length };
}
