export function getHighlightedOptionIndex(
  activeIndex: number,
  optionsLength: number,
  hasQuery: boolean,
  isRemoteSettled: boolean
): number {
  if (optionsLength <= 0) return -1
  if (activeIndex >= 0 && activeIndex < optionsLength) return activeIndex
  return hasQuery && isRemoteSettled ? 0 : -1
}
