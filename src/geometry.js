export const DIRECTIONS = {
  E: { dx: 1, dy: 0 },
  S: { dx: 0, dy: 1 },
  W: { dx: -1, dy: 0 },
  N: { dx: 0, dy: -1 },
};

export const PALETTE = {
  blue: '#4f8cff',
  orange: '#ff9f43',
  teal: '#2ec4b6',
  violet: '#b07cff',
};

export const COLOR_NAMES = Object.keys(PALETTE);
export const MAX_INTERVAL = 3;
export const TICK_MS = 500;

export const clone = (value) => JSON.parse(JSON.stringify(value));

export function cellOf(belt, index) {
  const d = DIRECTIONS[belt.dir];
  return { x: belt.x + d.dx * index, y: belt.y + d.dy * index };
}

export function headCell(belt) {
  return cellOf(belt, belt.length - 1);
}

export function nextFromHead(belt) {
  const d = DIRECTIONS[belt.dir];
  const head = headCell(belt);
  return { x: head.x + d.dx, y: head.y + d.dy };
}

export function key(x, y) {
  return `${x},${y}`;
}
