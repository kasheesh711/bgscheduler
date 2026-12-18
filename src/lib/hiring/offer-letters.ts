import { companyEmailUrl } from "@/lib/company-emails/render";
import { escapeEmailHtml as escape } from "@/lib/teacher-emails/render";

/** The standard offer letters, one for each contract type. HR selects one; nobody types offer terms (Kevin, 23 Nov 2026). */
const letter = (role: string, terms: string) => (name: string, subject: string) => `Dear ${name},

We are pleased to offer you the position of ${role} ${subject} tutor at BeGifted Education. Congratulations on your acceptance!

${terms}

At your appointment, you can read the full agreement and its appendices and ask questions before you sign.

We look forward to working with you.

BeGifted Education`;

// The terms paragraph is kept apart too, so the sign-off shows Gift the terms beside Approve.
const offer = (label: string, role: string, terms: string) => ({ label, terms, text: letter(role, terms) });

export const PART_TIME_TITLE = "Invitation to Sign the Part-Time Tutor Service Agreement";
// Google Doc 1FLeqxRSBBuHEqiBRcDnPUHDdASXk6Hg_JAnx_spCGDk. Keep the wording and bold labels verbatim.
const terms = `Key terms at a glance
Role and term
• Part-time tutoring as an independent contractor. The agreement runs for three years from the agreed start date, subject to its early termination terms.
• Prepare and teach individual or small-group lessons, record attendance and submit feedback in Wise, and follow BeGifted’s tutor standard.
On-site availability
• At least 12 hours per week: at least four hours Monday–Friday between 4 and 7 p.m., plus at least eight hours on Saturday and/or Sunday between 9 a.m. and 7 p.m.
• The agreement does not guarantee bookings or minimum earnings.
Teaching fees
• Teaching fees are paid at an hourly rate, before withholding tax. Rates vary by curriculum, course or level, and class size. We'll go through the applicable rates with you at the meeting.
• All tutors start at Tier 3. As a part-time tutor, you can progress up to Tier 2, which comes with a higher hourly rate. To be eligible, you'll need at least 400 teaching hours and to complete the applicable assessments.
• Part-time tutors may also have the opportunity to move to a full-time position. We'll explain the differences and the benefits that come with it at the meeting.
• The monthly pay period closes on the 25th. Payment is by bank transfer by the 5th of the following month.
Training and early departure
• BeGifted provides onboarding, training and mentoring.
• If you leave voluntarily, or the agreement is terminated for proven serious misconduct, within the first six months, you may need to repay part of the training cost.
• Any repayment is calculated pro rata by day from a maximum of THB 100,000, so it decreases as you complete more of the six months and ends once the period is over.
Scheduling and resignation
• Certain late cancellations, short-notice leave, or scheduling and reporting issues may result in administrative fees.
• Resignation normally requires 30 days’ written notice and completion of accepted bookings during that period. Short or unserved notice that affects an accepted booking may trigger a THB 10,000 fee, subject to the agreement’s exceptions.
Confidentiality and professional boundaries
• Protect student and parent data and BeGifted teaching materials. The agreement specifies THB 200,000 in damages for each qualifying confidentiality breach.
• Restrictions on privately tutoring certain BeGifted clients and recruiting certain BeGifted personnel apply during the agreement and for 24 months after it ends, unless BeGifted gives prior written consent.`;
const appointment = "Book a 30-minute contract signing with Chacha and Pakwalan";
const upload = "Upload your ID card and house registration on the booking page. Include any transcripts and certificates you have. Please do not email these documents.";
const partTime: ReturnType<typeof offer> = {
  label: "Part-time tutor",
  terms,
  text: (name) => `${PART_TIME_TITLE}

Dear Khun ${name.replace(/[\r\n]+/g, " ")},
Thank you for your interest in tutoring with BeGifted. We’d like to invite you to meet with our team to review and sign the Part-Time Tutor Service Agreement. You’ll have time to read the full agreement and its appendices and ask questions before signing.
Appointment :  ${appointment}.
Location :  Gaysorn Amarin Building 14 fl., right next to BTS Chidlom.
Contact : 082 995 6596

${terms}

${upload}
If you have questions you’d like to discuss, feel free to include them in your reply.

Kind regards,
BeGifted Education Co., Ltd.`,
};

export const termHeadings = new Set(terms.split("\n").filter(line => !line.startsWith("• ")));

export function partTimeHtml(text: string, link?: string, onboarding?: string) {
  const lines = text.split("\n").map(line => {
    const copy = escape(line);
    if (!line) return "";
    if (line.startsWith("Appointment :"))
      return `<strong>Appointment :</strong>  ${link ? `<a href="${escape(companyEmailUrl(link))}">${appointment}</a>` : appointment}.`;
    if (onboarding && line === setup) return `<a href="${escape(companyEmailUrl(onboarding))}">${copy}</a>`;
    if (line === PART_TIME_TITLE || termHeadings.has(line)) return `<strong>${copy}</strong>`;
    return copy.replace(/^(Location|Contact :)/, "<strong>$1</strong>");
  });
  return `<div style="font-family:Arial,Helvetica,sans-serif;line-height:1.5">${lines.join("<br>")}</div>`;
}

const setup = "Complete the tutor onboarding form before your appointment.";

export function partTimeMessage(offer: string, link: string, onboarding: string | null) {
  const body = onboarding ? offer.replace("\n" + upload, `\n${upload}\n${setup}`) : offer;
  const archivedBody = offer.replace(`\nAppointment :  ${appointment}.`, () => `\nAppointment :  ${appointment}: ${link}`);
  return {
    archivedBody,
    text: onboarding ? archivedBody.replace("\n" + upload, () => `\n${upload}\n${setup}\n${onboarding}`) : archivedBody,
    html: partTimeHtml(body, link, onboarding ?? undefined),
  };
}

export const OFFER_LETTERS = {
  part_time: partTime,
  full_time: offer("Full-time tutor", "full-time", "As a full-time tutor, you work at BeGifted on a regular weekly schedule. We pay you a monthly salary. Your contract shows your salary, your working hours and the full terms."),
  specialist: offer("Specialist tutor", "specialist", "As a specialist tutor, you teach your specialist subject to particular students when we offer you an assignment and you accept it. We pay you for each hour that you teach. Your contract shows your hourly rate and the full terms."),
} as const;
export type OfferType = keyof typeof OFFER_LETTERS;
export const OFFER_TYPES = Object.keys(OFFER_LETTERS) as [OfferType, ...OfferType[]];
