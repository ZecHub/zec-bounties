export function monthlyEarningsSeries(
  rows: ReadonlyArray<{ month: string; totalPaid: number }> | null | undefined,
) {
  let cumulative = 0;
  return (rows ?? []).map((row) => {
    const paid = Number(row.totalPaid) || 0;
    cumulative += paid;
    return {
      month: row.month,
      totalPaid: paid,
      cumulative: Number(cumulative.toFixed(4)),
    };
  });
}
