// Coordinates are permille of effective duration and of the original stock gap.
export type Curve = Array<[number, number]>;

export function validateCurve(points: Curve): void {
  if (!Array.isArray(points) || points.length < 2 || points.some((p, i) =>
    !Array.isArray(p) || p.length !== 2 || !p.every(Number.isInteger) ||
    (i === 0 ? p[0] !== 0 || p[1] !== 0 : p[0] <= points[i-1]![0] || p[1] < points[i-1]![1]) ||
    (i === points.length - 1 ? p[0] !== 1000 || p[1] !== 1000 : p[1] >= 1000))) {
    throw new Error('动员曲线须从 [0,0] 单调增长至 [1000,1000]，时间严格递增');
  }
}

// Only issuance is remapped. Stops, elapsed time and ETA use the original clock.
export function issueSeconds(seconds: number, duration: number, curve?: Curve): number {
  if (!curve || seconds <= 0 || seconds >= duration) return seconds;
  for (let i = 1; i < curve.length; i++) {
    const [x, y] = curve[i]!;
    if (seconds * 1000 > x * duration) continue;
    const [a, b] = curve[i - 1]!;
    return (b * duration + (seconds * 1000 - a * duration) * (y - b) / (x - a)) / 1000;
  }
  throw new Error('动员曲线缺少终点');
}
