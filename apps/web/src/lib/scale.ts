/** Graduations rondes (1, 2, 5 × 10ⁿ) couvrant 0 à `max`. La dernière dépasse toujours le maximum. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((factor) => factor * magnitude).find((value) => value >= rough) ?? rough;
  const ticks: number[] = [];
  for (let index = 0; index * step < max + step * 0.999; index += 1)
    ticks.push(Number((index * step).toPrecision(12)));
  return ticks;
}
