import { describe, expect, it, vi } from "vitest";
import {
  authorizeMember,
  openMember,
  openZipMember,
  readZipCentralDirectory,
  listZipMembers,
  extractCikFromName,
} from "./wide-universe-gate";

function allowlist(cik: string, start: string, end: string): Map<string, { start: string; end: string }> {
  const m = new Map();
  m.set(cik, { start, end });
  return m;
}

function localHeader(name: string): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const header = new Uint8Array(30 + nameBytes.length);
  header[0] = 0x50;
  header[1] = 0x4b;
  header[2] = 0x03;
  header[3] = 0x04;
  header[26] = nameBytes.length & 0xff;
  header[27] = (nameBytes.length >> 8) & 0xff;
  header.set(nameBytes, 30);
  return header;
}

function centralDirectoryEntry(name: string, dataLen: number, offset: number): Uint8Array {
  const nameBytes = new TextEncoder().encode(name);
  const cd = new Uint8Array(46 + nameBytes.length);
  cd[0] = 0x50;
  cd[1] = 0x4b;
  cd[2] = 0x01;
  cd[3] = 0x02;
  cd[24] = dataLen & 0xff;
  cd[25] = (dataLen >> 8) & 0xff;
  cd[28] = nameBytes.length & 0xff;
  cd[29] = (nameBytes.length >> 8) & 0xff;
  cd[42] = offset & 0xff;
  cd[43] = (offset >> 8) & 0xff;
  cd.set(nameBytes, 46);
  return cd;
}

function eocd(cdSize: number, cdOffset: number, nEntries: number): Uint8Array {
  const buf = new Uint8Array(22);
  buf[0] = 0x50;
  buf[1] = 0x4b;
  buf[2] = 0x05;
  buf[3] = 0x06;
  buf[8] = nEntries & 0xff;
  buf[9] = (nEntries >> 8) & 0xff;
  buf[10] = nEntries & 0xff;
  buf[11] = (nEntries >> 8) & 0xff;
  buf[12] = cdSize & 0xff;
  buf[13] = (cdSize >> 8) & 0xff;
  buf[14] = (cdSize >> 16) & 0xff;
  buf[15] = (cdSize >> 24) & 0xff;
  buf[16] = cdOffset & 0xff;
  buf[17] = (cdOffset >> 8) & 0xff;
  buf[18] = (cdOffset >> 16) & 0xff;
  buf[19] = (cdOffset >> 24) & 0xff;
  return buf;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function buildZip(dataByName: Record<string, Uint8Array>): Uint8Array {
  const names = Object.keys(dataByName);
  const parts: Uint8Array[] = [];
  let offset = 0;
  const cds: Uint8Array[] = [];
  for (const name of names) {
    const data = dataByName[name];
    const lh = localHeader(name);
    parts.push(lh);
    parts.push(data);
    cds.push(centralDirectoryEntry(name, data.byteLength, offset));
    offset += lh.byteLength + data.byteLength;
  }
  const cdBuf = concat(...cds);
  const eocdBuf = eocd(cdBuf.byteLength, offset, names.length);
  return concat(...parts, cdBuf, eocdBuf);
}

describe("wide-data ZIP member-opener gate", () => {
  const reserved = new Set(["0000712515", "0001618921", "0001519751"]);
  const dev = allowlist("0001378946", "2020-01-02", "2026-11-30");

  it("opens an eligible member exactly once and never opens denied members", () => {
    const opener = vi.fn(() => ({ bytes: new Uint8Array([1, 2, 3]) }));
    const zip = buildZip({
      "CIK0001378946-submissions-001.json": new Uint8Array([1, 2, 3]),
    });

    const allowed = openZipMember(
      zip,
      "CIK0001378946-submissions-001.json",
      "0001378946",
      "2020-01-02",
      "2026-11-30",
      dev,
      reserved,
      opener,
    );
    expect(allowed.decision.allowed).toBe(true);
    expect(allowed.payload).toEqual({ bytes: new Uint8Array([1, 2, 3]) });
    expect(opener).toHaveBeenCalledTimes(1);

    const deniedCases = [
      { name: "CIK0000712515-submissions-001.json", cik: "0000712515" },
      { name: "CIK0001618921-submissions-001.json", cik: "0001618921" },
      { name: "CIK0001519751-submissions-001.json", cik: "0001519751" },
      { name: "not-a-cik-file.json", cik: null },
      { name: "CIK9999999999-submissions-001.json", cik: "9999999999" },
    ];
    const callsBefore = opener.mock.calls.length;
    for (const dc of deniedCases) {
      const res = openZipMember(
        zip,
        dc.name,
        dc.cik,
        null,
        null,
        dev,
        reserved,
        opener,
      );
      expect(res.decision.allowed).toBe(false);
      expect(res.payload).toBeNull();
    }
    expect(opener.mock.calls.length).toBe(callsBefore);
    expect(opener).toHaveBeenCalledTimes(1);
  });

  it("denies reserved member name paired with an allowed CIK", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const zip = buildZip({
      "CIK0000712515-reserved.json": new Uint8Array([1]),
    });
    const res = openZipMember(
      zip,
      "CIK0000712515-reserved.json",
      "0001378946",
      "2020-01-02",
      "2026-11-30",
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(false);
    expect(opener).not.toHaveBeenCalled();
  });

  it("denies caller-supplied CIK that mismatches the member name", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const zip = buildZip({
      "CIK0001378946-submissions-001.json": new Uint8Array([1]),
    });
    const res = openZipMember(
      zip,
      "CIK0001378946-submissions-001.json",
      "0000712515",
      "2020-01-02",
      "2026-11-30",
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(false);
    expect(opener).not.toHaveBeenCalled();
  });

  it("parses payload containing a fake local-header signature", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const zip = buildZip({
      "CIK0001378946-submissions-001.json": new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]),
    });
    const res = openZipMember(
      zip,
      "CIK0001378946-submissions-001.json",
      "0001378946",
      "2020-01-02",
      "2026-11-30",
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(true);
    expect(opener).toHaveBeenCalledTimes(1);
  });

  it("denies duplicate member entry", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const dupName = "CIK0001378946-submissions-001.json";
    const nameBytes = new TextEncoder().encode(dupName);
    const data = new Uint8Array([1, 2, 3]);
    const lh = localHeader(dupName);
    const cd = centralDirectoryEntry(dupName, data.byteLength, 0);
    const cd2 = new Uint8Array(cd);
    const cdStart = lh.byteLength + data.byteLength;
    const eocdBuf = eocd(cd.byteLength * 2, cdStart, 2);
    const zip = concat(lh, data, cd, cd2, eocdBuf);
    const res = openZipMember(
      zip,
      dupName,
      "0001378946",
      "2020-01-02",
      "2026-11-30",
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("duplicate member");
    expect(opener).not.toHaveBeenCalled();
  });

  it("denies malformed directory", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const res = openZipMember(
      new Uint8Array([0x00, 0x01, 0x02, 0x03]),
      "any.json",
      "0001378946",
      null,
      null,
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("malformed zip directory");
    expect(opener).not.toHaveBeenCalled();
  });

  it("denies out-of-interval members before payload access", () => {
    const opener = vi.fn(() => ({ ok: true }));
    const zip = buildZip({
      "CIK0001378946-submissions-001.json": new Uint8Array([1]),
    });
    const res = openZipMember(
      zip,
      "CIK0001378946-submissions-001.json",
      "0001378946",
      "2027-01-01",
      "2027-12-31",
      dev,
      reserved,
      opener,
    );
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("out-of-interval member");
    expect(res.payload).toBeNull();
    expect(opener).not.toHaveBeenCalled();
  });

  it("authorizeMember denies unresolved, reserved and unparseable", () => {
    expect(authorizeMember({ name: "a.json", cik: "0000712515", parseable: true }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: "9999999999", parseable: true }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: null, parseable: false }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: "0001378946", intervalStart: "2020-01-02", intervalEnd: "2026-11-30", parseable: true }, dev, reserved).allowed).toBe(true);
  });

  it("readZipCentralDirectory returns null for malformed input", () => {
    expect(readZipCentralDirectory(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readZipCentralDirectory(new Uint8Array([]))).toBeNull();
  });

  it("listZipMembers returns entries from a valid synthetic ZIP", () => {
    const zip = buildZip({
      "CIK0001378946-submissions-001.json": new Uint8Array([1, 2, 3]),
    });
    const members = listZipMembers(zip);
    expect(members.length).toBe(1);
    expect(members[0].name).toBe("CIK0001378946-submissions-001.json");
  });

  it("extractCikFromName parses CIK prefix", () => {
    expect(extractCikFromName("CIK0001378946-submissions-001.json")).toBe("0001378946");
    expect(extractCikFromName("no-cik.json")).toBeNull();
  });
});
describe("gate item 1: member interval date provenance (cecb891)", () => {
  const reserved = new Set(["0000712515"]);
  const dev = allowlist("0001378946", "2020-01-02", "2026-11-30");

  function opener() { return { opened: true }; }
  const zip = buildZip({ "CIK0001378946-submissions-001.json": new Uint8Array([1]) });

  it("absent dates (null,null) deny and never open", () => {
    const o = vi.fn(opener);
    const res = openZipMember(zip, "CIK0001378946-submissions-001.json", "0001378946", null, null, dev, reserved, o);
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("missing member interval provenance");
    expect(res.payload).toBeNull();
    expect(o).not.toHaveBeenCalled();
  });

  it("partial start-only date denies and never opens", () => {
    const o = vi.fn(opener);
    const res = openZipMember(zip, "CIK0001378946-submissions-001.json", "0001378946", "2020-01-02", null, dev, reserved, o);
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("missing member interval provenance");
    expect(o).not.toHaveBeenCalled();
  });

  it("partial end-only date denies and never opens", () => {
    const o = vi.fn(opener);
    const res = openZipMember(zip, "CIK0001378946-submissions-001.json", "0001378946", null, "2026-11-30", dev, reserved, o);
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("missing member interval provenance");
    expect(o).not.toHaveBeenCalled();
  });

  it("out-of-interval dates deny and never open", () => {
    const o = vi.fn(opener);
    const res = openZipMember(zip, "CIK0001378946-submissions-001.json", "0001378946", "2027-01-01", "2027-12-31", dev, reserved, o);
    expect(res.decision.allowed).toBe(false);
    expect(res.decision.reason).toBe("out-of-interval member");
    expect(o).not.toHaveBeenCalled();
  });

  it("verified in-interval dates allow and open once", () => {
    const o = vi.fn(opener);
    const res = openZipMember(zip, "CIK0001378946-submissions-001.json", "0001378946", "2020-01-02", "2026-11-30", dev, reserved, o);
    expect(res.decision.allowed).toBe(true);
    expect(res.payload).toEqual({ opened: true });
    expect(o).toHaveBeenCalledTimes(1);
  });

  it("authorizeMember denies absent dates through the same entry point", () => {
    expect(authorizeMember({ name: "a.json", cik: "0001378946", intervalStart: null, intervalEnd: null, parseable: true }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: "0001378946", intervalStart: "2020-01-02", intervalEnd: null, parseable: true }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: "0001378946", intervalStart: null, intervalEnd: "2026-11-30", parseable: true }, dev, reserved).allowed).toBe(false);
    expect(authorizeMember({ name: "a.json", cik: "0001378946", intervalStart: "2020-01-02", intervalEnd: "2026-11-30", parseable: true }, dev, reserved).allowed).toBe(true);
  });
});
