/**
 * Runs at most `max` of the given tasks at once; the rest wait their turn, first come first
 * served. A slot is handed straight to the next in line, so the count never exceeds `max`.
 */
export function limiter(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (running >= max) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next(); else running--;
    }
  };
}
