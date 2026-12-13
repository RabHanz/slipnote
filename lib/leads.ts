/**
 * Lead capture: pull an email address or a phone number out of what someone
 * typed in a DM, and check it is plausible before it is stored.
 */
export type LeadKind = "email" | "phone" | "answer";

/** The campaign's setting to a kind; anything unknown is an email, as before. */
export function leadKindOf(type: string | null | undefined): LeadKind {
  return type === "phone" || type === "answer" ? type : "email";
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function extractLead(kind: LeadKind, text: string): string | null {
  // A free answer to the campaign's question: whatever they typed.
  if (kind === "answer") return text.trim().slice(0, 500) || null;
  if (kind === "email") {
    const m = text.match(EMAIL);
    return m ? m[0].toLowerCase() : null;
  }
  // Phone: the longest run of digits, spaces, dots, dashes and brackets,
  // with an optional leading +. 7 to 15 digits (E.164 allows 15).
  const runs = text.match(/\+?[\d][\d\s().-]{5,}\d/g) ?? [];
  for (const run of runs.sort((a, b) => b.length - a.length)) {
    const digits = run.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      return (run.trim().startsWith("+") ? "+" : "") + digits;
    }
  }
  return null;
}

export const LEAD_PROMPT_DEFAULT: Record<LeadKind, string> = {
  email: "Before I send it over, what's the best email for you? I'll send the link there too.",
  phone: "Before I send it over, what's the best phone number for you?",
  answer: "Before I send it over, one quick question: what brings you here?",
};

export const LEAD_RETRY: Record<LeadKind, string> = {
  email: "Hmm, that doesn't look like an email address. Could you type it again? Like name@example.com",
  phone: "Hmm, that doesn't look like a phone number. Could you type it again, with the country code?",
  answer: "Could you type your answer? Then I'll send it right over.",
};

/** CSV with a header row; every cell quoted, so commas and quotes are safe. */
export function toCsv(rows: (string | null | undefined)[][]): string {
  const cell = (v: string | null | undefined) => {
    let s = v ?? "";
    // A leading = + - @ makes spreadsheets run the cell as a formula.
    if (/^[=+\-@]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
