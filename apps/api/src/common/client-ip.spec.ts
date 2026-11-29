import { describe, expect, it } from "vitest";
import { clientIp, isLocalPeer } from "./client-ip";

describe("clientIp", () => {
  it("uses the socket address when the peer is public and ignores a forged header", () => {
    expect(
      clientIp({ socket: { remoteAddress: "203.0.113.9" }, headers: { "x-forwarded-for": "1.1.1.1" } }),
    ).toBe("203.0.113.9");
  });

  it("behind the local proxy, takes the right-most public hop (the one the proxy added)", () => {
    expect(
      clientIp({
        socket: { remoteAddress: "127.0.0.1" },
        headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.4" },
      }),
    ).toBe("198.51.100.4");
  });

  it("skips our own proxies on the right", () => {
    expect(
      clientIp({ socket: { remoteAddress: "::1" }, headers: { "x-forwarded-for": "198.51.100.4, 10.0.0.2" } }),
    ).toBe("198.51.100.4");
  });

  it("treats a unix socket (no address) as the local proxy", () => {
    expect(clientIp({ socket: { remoteAddress: undefined }, headers: { "x-forwarded-for": "198.51.100.7" } })).toBe(
      "198.51.100.7",
    );
  });

  it("two visitors behind the same proxy get different keys", () => {
    const a = clientIp({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "198.51.100.1" } });
    const b = clientIp({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": "198.51.100.2" } });
    expect(a).not.toBe(b);
  });

  it("strips IPv4-mapped IPv6 and never returns empty", () => {
    expect(clientIp({ socket: { remoteAddress: "::ffff:203.0.113.5" } })).toBe("203.0.113.5");
    expect(clientIp({ socket: { remoteAddress: "127.0.0.1" } })).toBe("127.0.0.1");
    expect(clientIp({})).toBe("unknown");
  });

  it("handles an array header", () => {
    expect(clientIp({ socket: { remoteAddress: "127.0.0.1" }, headers: { "x-forwarded-for": ["198.51.100.8"] } })).toBe(
      "198.51.100.8",
    );
  });
});

describe("isLocalPeer", () => {
  it("classifies private and public ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "172.16.5.4", "::1", "fd00::1", ""]) {
      expect(isLocalPeer(ip)).toBe(true);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "2001:db8::1"]) expect(isLocalPeer(ip)).toBe(false);
  });
});
