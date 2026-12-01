// Local x/z are east/south in the source DEM's WGS84 tangent-plane projection.
const count = 161;
const spacing = 31.25;
const defaultCenter = { east: -1812.5, north: -1406.25 };

export function terrainCenter(params) {
  if (!params.has('east') && !params.has('north')) return defaultCenter;
  function read(name) {
    const text = params.get(name);
    if (text == null || !text.trim()) throw Error('地形窗口缺少 ' + name + ' 坐标');
    const offset = Number(text);
    if (!Number.isFinite(offset) || Math.abs(offset) > 2260)
      throw Error('地形窗口中心须位于东、北 ±2260 m 范围内');
    return offset;
  }
  return { east: read('east'), north: read('north') };
}

export async function loadWoraksanTerrain(params = new URLSearchParams()) {
  const center = terrainCenter(params);
  const url = new URL('./assets/woraksan/height.i16le', import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw new Error('月岳山 DEM 读取失败');
  return woraksanTerrain(await response.arrayBuffer(), center);
}

export function woraksanTerrain(bytes, center = defaultCenter) {
  const centerColumn = 80 + center.east / spacing;
  const centerRow = 80 - center.north / spacing;
  if (bytes.byteLength !== count * count * 2) throw new Error('月岳山 DEM 尺寸错误');
  const view = new DataView(bytes);
  function sample(row, column) {
    return view.getInt16((row * count + column) * 2, true);
  }
  function height(x, z) {
    const fx = Math.max(0, Math.min(count - 1, centerColumn + x / spacing));
    const fz = Math.max(0, Math.min(count - 1, centerRow + z / spacing));
    const c = Math.min(count - 2, Math.floor(fx));
    const r = Math.min(count - 2, Math.floor(fz));
    const u = fx - c, v = fz - r;
    return (1 - v) * ((1 - u) * sample(r, c) + u * sample(r, c + 1)) +
      v * ((1 - u) * sample(r + 1, c) + u * sample(r + 1, c + 1));
  }
  return {
    id: 'woraksan', name: '月岳山实地高程', sourceStep: spacing, centerColumn, centerRow, count,
    centerOffset: center,
    height,
  };
}
