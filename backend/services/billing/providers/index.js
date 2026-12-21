import { env } from "../../../config/env.js";
import { createRazorpayProvider } from "./razorpayProvider.js";
import { createSimulatedProvider } from "./simulatedProvider.js";

/*
| The ONE place that decides which payment gateway is used (env.PAYMENT_MODE). Billing code only ever calls
| getProvider(). The instance is built lazily and cached for the life of the process.
| Tests replace it with setProviderForTests(fake) and put it back with resetProvider().
*/
let cached = null;

export const getProvider = () => {
  if (cached) return cached;
  if (env.PAYMENT_MODE === "razorpay") {
    cached = createRazorpayProvider();
  } else {
    // validateEnv() already stops a production boot without an explicit secret; this is the second lock.
    if (env.isProduction && !env.hasExplicitSimulatedSecret) {
      throw new Error("Refusing to start the simulated payment provider in production without SIMULATED_WEBHOOK_SECRET");
    }
    cached = createSimulatedProvider({ secret: env.SIMULATED_WEBHOOK_SECRET });
  }
  return cached;
};

export const setProviderForTests = (provider) => {
  cached = provider;
};
export const resetProvider = () => {
  cached = null;
};
