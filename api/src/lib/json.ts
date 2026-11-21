/** Parse a JSON column, falling back when empty or invalid. */
export function pj<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export const js = (value: unknown): string => JSON.stringify(value ?? null);
