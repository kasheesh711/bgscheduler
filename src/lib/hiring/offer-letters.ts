/** The standard offer letters, one for each contract type. HR selects one; nobody types offer terms (Kevin, 23 Nov 2026). */
const letter = (role: string, terms: string) => (name: string, subject: string) => `Dear ${name},

We are pleased to offer you the position of ${role} ${subject} tutor at BeGifted Education. Congratulations on your acceptance!

${terms}

At your appointment, you can read the full agreement and its appendices and ask questions before you sign.

We look forward to working with you.

BeGifted Education`;

// The terms paragraph is kept apart too, so the sign-off shows Gift the terms beside Approve.
const offer = (label: string, role: string, terms: string) => ({ label, terms, text: letter(role, terms) });

export const OFFER_LETTERS = {
  part_time: offer("Part-time tutor", "part-time", `Under the Part-Time Tutor Service Agreement, you work as an independent contractor for three years from the agreed start date, subject to early termination. You prepare and teach individual or small-group lessons, record attendance and feedback in Wise, and follow the BeGifted tutor standard.

Onsite availability
Make at least 12 hours available each week. Include at least four hours on weekdays between 4 and 7 pm and eight hours on weekends between 9 am and 7 pm. The agreement does not guarantee bookings or minimum earnings.

Teaching fees
We pay hourly rates before withholding tax. Rates depend on curriculum, course or level, and class size. We will review your rates at the meeting. All tutors start at Tier 3. To qualify for Tier 2, the highest part-time tier with a higher hourly rate, you need at least 400 teaching hours and the required assessments. We can also discuss possible full-time work and benefits. The pay period ends on the 25th. We pay by bank transfer by the 5th of the next month.

Training and early departure
We provide onboarding, training and mentoring. If you leave voluntarily or we terminate the agreement for proven serious misconduct in the first six months, you may have to repay training costs. The maximum is THB 100,000. It decreases daily on a pro rata basis to zero after six months.

Scheduling and resignation
Late cancellations, short-notice leave and scheduling or reporting issues may incur administrative fees. Resignation normally requires 30 days’ written notice and completion of accepted bookings during that period. Short or unserved notice that affects an accepted booking may incur a THB 10,000 fee, subject to the exceptions in the agreement.

Confidentiality and professional boundaries
Protect student and parent data and BeGifted teaching materials. The agreement specifies THB 200,000 in damages for each qualifying confidentiality breach. Restrictions on private tutoring for certain BeGifted clients and recruitment of certain BeGifted personnel apply during the agreement and for 24 months after it ends, unless BeGifted gives prior written consent.`),
  full_time: offer("Full-time tutor", "full-time", "As a full-time tutor, you work at BeGifted on a regular weekly schedule. We pay you a monthly salary. Your contract shows your salary, your working hours and the full terms."),
  specialist: offer("Specialist tutor", "specialist", "As a specialist tutor, you teach your specialist subject to particular students when we offer you an assignment and you accept it. We pay you for each hour that you teach. Your contract shows your hourly rate and the full terms."),
} as const;

export type OfferType = keyof typeof OFFER_LETTERS;
export const OFFER_TYPES = Object.keys(OFFER_LETTERS) as [OfferType, ...OfferType[]];
