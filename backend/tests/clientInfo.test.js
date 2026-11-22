import test from "node:test";
import assert from "node:assert/strict";
import {
  fingerprintOf,
  ipPrefixOf,
  isPrivateIp,
  lookupGeo,
  maskIp,
  parseUserAgent,
} from "../utils/clientInfo.js";

const UA = {
  chromeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  chromeWinNewer:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  safariIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
  firefoxLinux: "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0",
  edgeWin:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.144 Mobile Safari/537.36",
};

test("maskIp: IPv4 keeps two octets, IPv6 keeps two groups, junk is Unknown", () => {
  assert.equal(maskIp("203.0.113.9"), "203.0.*.*");
  assert.equal(maskIp("::ffff:203.0.113.9"), "203.0.*.*");
  assert.equal(maskIp("2001:db8:abcd:12::1"), "2001:db8:*");
  assert.equal(maskIp(""), "Unknown");
  assert.equal(maskIp("not-an-ip"), "Unknown");
});

test("ipPrefixOf: two octets for IPv4, three groups for IPv6", () => {
  assert.equal(ipPrefixOf("203.0.113.9"), "203.0");
  assert.equal(ipPrefixOf("2001:db8:abcd:12::1"), "2001:db8:abcd");
});

test("isPrivateIp: private, loopback, link-local, CGNAT and unknown are private; public is not", () => {
  for (const ip of ["10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.5", "127.0.0.1",
    "::1", "fc00::1", "fd12:3456::1", "fe80::1", "169.254.1.1", "::ffff:192.168.0.2", "", undefined]) {
    assert.equal(isPrivateIp(ip), true, `${ip} should be private`);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "203.0.113.9", "2606:4700:4700::1111"]) {
    assert.equal(isPrivateIp(ip), false, `${ip} should be public`);
  }
});

test("lookupGeo: private IP is 'Local network' with null country", () => {
  assert.deepEqual(lookupGeo("192.168.1.10"), { country: null, city: null, location: "Local network" });
});

test("lookupGeo: public IP resolves a country", () => {
  const geo = lookupGeo("8.8.8.8");
  assert.equal(geo.country, "US");
  assert.ok(geo.location.includes("US"));
});

test("parseUserAgent: six real user agents + empty", () => {
  assert.deepEqual(parseUserAgent(UA.chromeWin), {
    browser: "Chrome", os: "Windows", deviceType: "desktop", deviceLabel: "Chrome on Windows",
  });
  const ios = parseUserAgent(UA.safariIos);
  assert.equal(ios.deviceType, "mobile");
  assert.equal(ios.os, "iOS");
  assert.match(ios.deviceLabel, /Safari on iOS/);
  assert.equal(parseUserAgent(UA.firefoxLinux).deviceLabel, "Firefox on Linux");
  assert.equal(parseUserAgent(UA.edgeWin).deviceLabel, "Edge on Windows");
  const android = parseUserAgent(UA.chromeAndroid);
  assert.equal(android.deviceType, "mobile");
  assert.equal(android.os, "Android");
  assert.deepEqual(parseUserAgent(""), {
    browser: "Unknown", os: "Unknown", deviceType: "other", deviceLabel: "Unknown device",
  });
  assert.equal(parseUserAgent(undefined).deviceLabel, "Unknown device");
});

test("fingerprint: stable across browser versions, different across browsers/OS/device type", () => {
  const a = fingerprintOf(parseUserAgent(UA.chromeWin));
  const b = fingerprintOf(parseUserAgent(UA.chromeWinNewer));
  assert.equal(a, b);
  assert.notEqual(a, fingerprintOf(parseUserAgent(UA.firefoxLinux)));
  assert.notEqual(a, fingerprintOf(parseUserAgent(UA.edgeWin)));
  assert.notEqual(a, fingerprintOf(parseUserAgent(UA.chromeAndroid)));
  assert.equal(a.length, 16);
});
