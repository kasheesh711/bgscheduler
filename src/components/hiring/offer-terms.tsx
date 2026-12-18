import { termHeadings } from "@/lib/hiring/offer-letters";

export function OfferTerms({ className, text }: { className: string; text: string }) {
  return <div className={className}>{text.split("\n").map((line, index) =>
    <div key={index}>{termHeadings.has(line) ? <strong>{line}</strong> : line}</div>
  )}</div>;
}
