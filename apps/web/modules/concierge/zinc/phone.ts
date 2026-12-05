// The buyer's phone, as Zinc takes it on an order.

/**
 * Digits only, a leading US country code dropped. Null unless it's shaped like a number the North
 * American plan assigns: area code and exchange start 2-9, the area code isn't 555 or N11 (Zinc
 * refuses those at order time), and it isn't a fictional 555-01xx. Zinc also refuses area codes
 * not yet in use, which a shape can't tell; the order then fails saying to check the phone.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return null;
  if (/^(555|[2-9]11)/.test(digits) || /^\d{3}55501\d{2}$/.test(digits)) return null;
  return digits;
}
