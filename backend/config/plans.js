// Seed data for the three plans (doc 1, D15). Prices are integer paise: 14900 = Rs 149.00.
// Placeholder prices, change them here and run `npm run billing:seed-plans` again.
// A price change creates no new rows: seeding upserts by `code`. Existing subscriptions keep the price
// they paid (Subscription.priceSnapshotPaise), a new price applies to the next purchase.
export const PLAN_SEED = Object.freeze([
  {
    code: "basic",
    name: "Basic",
    pricePaise: 14900,
    maxStreams: 1,
    maxQuality: 480,
    rank: 1,
    features: ["Watch on 1 screen at a time", "Standard definition (480p)", "Cancel anytime"],
  },
  {
    code: "standard",
    name: "Standard",
    pricePaise: 29900,
    maxStreams: 2,
    maxQuality: 720,
    rank: 2,
    features: ["Watch on 2 screens at a time", "HD (720p)", "Cancel anytime"],
  },
  {
    code: "premium",
    name: "Premium",
    pricePaise: 49900,
    maxStreams: 4,
    maxQuality: 1080,
    rank: 3,
    features: ["Watch on 4 screens at a time", "Full HD (1080p)", "Cancel anytime"],
  },
]);
