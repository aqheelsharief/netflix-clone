const ITEMS = [
  {
    q: "When am I charged?",
    a: "When you subscribe, and then once a month on the same day. In Test Mode nothing real is ever charged.",
  },
  {
    q: "What happens when I cancel?",
    a: "You keep access until the end of the period you paid for. After that your plan ends and nothing more is charged.",
  },
  {
    q: "How do plan changes work?",
    a: "Upgrades start now and you pay the difference for the rest of the period. Downgrades start at your next renewal.",
  },
];

export default function PricingFaq() {
  return (
    <section aria-labelledby="faq-heading" className="mt-12">
      <h2 id="faq-heading" className="mb-4 text-xl font-bold">Questions</h2>
      <div className="divide-y divide-white/10 rounded-lg ring-1 ring-white/10">
        {ITEMS.map((item) => (
          <details key={item.q} className="group px-5 py-4">
            <summary className="cursor-pointer list-none font-medium text-white marker:content-none focus-visible:outline-2 focus-visible:outline-white">
              {item.q}
            </summary>
            <p className="mt-2 text-sm text-white/70">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
