// Plain words for a customer payment, the same on every screen.

export const PAYMENT_FOR: Record<string, string> = {
  RENTAL_PAYMENT: "Rent",
  ADVANCE: "Advance",
  SECURITY_DEPOSIT: "Security deposit",
  DEPOSIT_REFUND: "Deposit given back",
  DAMAGE_SETTLEMENT: "Damage charges",
  REFUND: "Money given back",
  TDS: "TDS held by customer",
};

/** Ways money is taken. Older records may show another word. */
export const PAID_BY: Record<string, string> = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CHEQUE: "Cheque",
  CARD: "Card",
  ONLINE: "Online",
  OTHER: "Other",
};

/** Money that went back to the customer. */
export const isGivenBack = (type: string) => type === "DEPOSIT_REFUND" || type === "REFUND";
