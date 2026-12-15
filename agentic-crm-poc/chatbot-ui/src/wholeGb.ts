// The Core contract stores whole GB. Accept familiar decimal notation only when it is exact.
export function wholeGb(value: string, max = 1000): number | null {
  if (!/^\d{1,4}(?:\.0{1,2})?$/.test(value)) return null;
  const amount = Number(value);
  return amount <= max ? amount : null;
}
