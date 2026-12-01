export function calculateCommissionSplitPaisa(amountPaisa) {
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa <= 0) throw new TypeError("Booking amount must be positive integer paisa.");
  const commissionPaisa = Math.round(amountPaisa / 10);
  return { amountPaisa, commissionPaisa, partnerPaisa: amountPaisa - commissionPaisa };
}
