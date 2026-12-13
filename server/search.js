export function escapeLikeTerm(value) {
  return String(value || "").replace(/[\\%_]/g, "\\$&");
}
