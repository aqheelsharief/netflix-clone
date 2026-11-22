// Suspicious-login engine. PURE: no DB, no Date.now(), no req.
// The caller gathers the inputs (see authController.login) and passes them in.
//
// It only ever produces an ALERT decision. It never blocks a login: VPNs, shared
// networks and dynamic IPs make "unusual" a hint, not proof.

export const RULES = Object.freeze({
  NEW_DEVICE: { weight: 40, setting: "alertOnNewDevice" },
  NEW_COUNTRY: { weight: 40, setting: "alertOnUnusualLocation" },
  NEW_NETWORK: { weight: 5, setting: "alertOnUnusualLocation" },
  REPEATED_FAILURES: { weight: 30, setting: "alertOnFailures" }, // 50 at >= 5 failures
});

const DETAIL = {
  NEW_DEVICE: "Signed in from a device we haven't seen before",
  NEW_COUNTRY: "Signed in from a country we haven't seen before (this can also be a VPN or travel)",
  NEW_NETWORK: "Signed in from a new network",
  REPEATED_FAILURES: "There were several failed sign-in attempts shortly before this sign-in",
};

const byWeightThenCode = (a, b) => b.weight - a.weight || a.code.localeCompare(b.code);

/**
 * @param {{successfulLogins: Array<{fingerprint:string,country:string|null,ipPrefix:string}>, recentFailures:number}} history
 * @param {{fingerprint:string,country:string|null,ipPrefix:string,isPrivateIp:boolean}} current
 * @param {{alertOnNewDevice:boolean,alertOnUnusualLocation:boolean,alertOnFailures:boolean,threshold:number}} settings
 */
export const assessLogin = (history, current, settings) => {
  const logins = history?.successfulLogins ?? [];

  // The very first login can't be "unusual": there is nothing to compare with.
  if (logins.length === 0) {
    return { firstLogin: true, score: 0, reasons: [], suppressed: [], shouldAlert: false };
  }

  const knownFingerprints = new Set(logins.map((l) => l.fingerprint));
  const knownCountries = new Set(logins.map((l) => l.country).filter(Boolean));
  const knownPrefixes = new Set(logins.map((l) => l.ipPrefix).filter(Boolean));

  const detected = [];
  const add = (code, weight) => detected.push({ code, weight, detail: DETAIL[code] });

  if (!knownFingerprints.has(current.fingerprint)) add("NEW_DEVICE", RULES.NEW_DEVICE.weight);

  // Country rules are skipped entirely for private/loopback IPs and unknown geo (country null),
  // so local development never produces location alerts.
  if (current.country) {
    if (knownCountries.size > 0 && !knownCountries.has(current.country)) {
      add("NEW_COUNTRY", RULES.NEW_COUNTRY.weight);
    } else if (
      knownCountries.has(current.country) &&
      !current.isPrivateIp &&
      current.ipPrefix &&
      !knownPrefixes.has(current.ipPrefix)
    ) {
      // Same country, but a new ISP block. Tiny weight: exact IP alone never matters.
      add("NEW_NETWORK", RULES.NEW_NETWORK.weight);
    }
  }

  const failures = history?.recentFailures ?? 0;
  if (failures >= 5) add("REPEATED_FAILURES", 50);
  else if (failures >= 3) add("REPEATED_FAILURES", 30);

  detected.sort(byWeightThenCode);

  const enabled = [];
  const suppressed = [];
  for (const item of detected) {
    if (settings?.[RULES[item.code].setting]) enabled.push(item);
    else suppressed.push(item.code);
  }

  const score = Math.min(100, enabled.reduce((sum, r) => sum + r.weight, 0));

  return {
    firstLogin: false,
    score,
    reasons: enabled,
    suppressed,
    shouldAlert: score >= settings.threshold,
  };
};
