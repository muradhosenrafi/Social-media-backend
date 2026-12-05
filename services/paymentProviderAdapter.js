/**
 * Provider integration contract. Implement this adapter only after the business
 * has an approved provider account and the provider's official API/webhook docs.
 * Never interpret a local MongoDB status as proof that funds are held.
 */
export class PaymentProviderAdapter {
  // No approved provider implementation is installed; environment flags alone
  // must never enable custody or settlement.
  get isConfigured() { return false; }

  async verifyIncomingPayment() {
    throw new Error("Payment provider integration is pending; no provider API has been configured.");
  }

  async holdFunds() {
    throw new Error("Provider-side custody is unavailable until an approved provider adapter is configured.");
  }

  async releaseSettlement() {
    throw new Error("Provider settlement is unavailable until an approved provider adapter is configured.");
  }

  async issueRefund() {
    throw new Error("Provider refunds are unavailable until an approved provider adapter is configured.");
  }
}

export const paymentProvider = new PaymentProviderAdapter();
