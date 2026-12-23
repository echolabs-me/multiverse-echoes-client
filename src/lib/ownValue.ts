/**
 * `map`'s own property `key`, or `undefined`. A plain `map[key]` with a value
 * the server sent also reads what every object inherits: `constructor` or
 * `__proto__` would answer a function or an object, which then draws nothing
 * or throws.
 */
export function ownValue<T>(
  map: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}
