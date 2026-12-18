// Give each procedural object its own sequence so scene order cannot change its appearance.
export function seededRandom(seed) {
  return () => {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}
