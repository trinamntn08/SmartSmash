export function distribution(values: number[]) {
  values.sort((a, b) => a - b);
  if (values.length === 0) return { median: null, p90: null };
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle];
  return { median, p90: values[Math.ceil(values.length * 0.9) - 1] };
}
