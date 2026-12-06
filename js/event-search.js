export function normalizeEventSearch(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
