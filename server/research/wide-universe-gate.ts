export interface MemberDescriptor {
  name: string;
  cik?: string | null;
  intervalStart?: string | null;
  intervalEnd?: string | null;
  parseable: boolean;
}

export interface GateDecision {
  allowed: boolean;
  reason: string;
}

export interface IntervalEntry {
  start: string;
  end: string;
}

export function authorizeMember(
  member: MemberDescriptor,
  allowlist: Map<string, IntervalEntry>,
  reservedCiks: Set<string>,
): GateDecision {
  // Unparseable member names are denied before any payload access.
  if (!member.parseable || !member.cik) {
    return { allowed: false, reason: "unparseable member" };
  }

  // Reserved CIKs are excluded across every class, rename and interval.
  if (reservedCiks.has(member.cik)) {
    return { allowed: false, reason: "reserved CIK not in allowlist" };
  }

  // Unresolved: CIK not present in the verified interval allowlist.
  const entry = allowlist.get(member.cik);
  if (!entry) {
    return { allowed: false, reason: "unresolved CIK not in allowlist" };
  }

  // Out-of-interval: member interval must fall inside the verified interval.
  // Absent or partial member dates deny before any payload access; the gate never authorizes a CIK without a verified, contained interval.
  if (member.intervalStart == null || member.intervalEnd == null) { return { allowed: false, reason: "missing member interval provenance" }; }
  const dates = [member.intervalStart, member.intervalEnd, entry.start, entry.end];
  if (dates.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
    || member.intervalStart > member.intervalEnd || entry.start > entry.end
    || member.intervalStart < entry.start || member.intervalEnd > entry.end) {
    return { allowed: false, reason: "out-of-interval member" };
  }
  return { allowed: true, reason: "eligible" };
  }

export function openMember<T>(
  member: MemberDescriptor,
  allowlist: Map<string, IntervalEntry>,
  reservedCiks: Set<string>,
  opener: () => T,
): { decision: GateDecision; payload: T | null } {
  const decision = authorizeMember(member, allowlist, reservedCiks);
  if (!decision.allowed) {
    return { decision, payload: null };
  }
  return { decision, payload: opener() };
}

export interface ZipDirectoryEntry {
  name: string;
  uncompressedSize: number;
  offset: number; // local header offset from central directory
  directoryOffset: number;
  compressedSize: number;
  flags: number;
  method: number;
  crc: number;
}

// ZIP signatures (little-endian bytes read as uint32).
const ZIP_CENTRAL_DIRECTORY_SIG = 0x02014b50; // PK\x01\x02
const ZIP_END_OF_CENTRAL_DIRECTORY_SIG = 0x06054b50; // PK\x05\x06

// Member names encode the CIK: CIK<10 digits>-<rest>.
const CIK_NAME_PATTERN = /^CIK(\d{10})-/;

function readUint32Le(bytes: Uint8Array, off: number): number {
  return (
    bytes[off] |
    (bytes[off + 1] << 8) |
    (bytes[off + 2] << 16) |
    (bytes[off + 3] << 24)
  ) >>> 0;
}

function readUint16Le(bytes: Uint8Array, off: number): number {
  return bytes[off] | (bytes[off + 1] << 8);
}

/**
 * Derive the CIK embedded in a validated member name.
 * Returns null when the name does not carry a CIK prefix.
 */
export function extractCikFromName(name: string): string | null {
  const m = CIK_NAME_PATTERN.exec(name);
  return m ? m[1] : null;
}

/**
 * Read the actual ZIP central directory with bounds checks.
 *
 * Locates the end-of-central-directory record at the end of the file, then
 * walks the central directory entries. Each entry's name, sizes and local
 * header offset are read from the directory itself. Never inflates payload
 * bytes. Returns null for a missing or malformed directory.
 */
export function readZipCentralDirectory(zipBytes: Uint8Array): ZipDirectoryEntry[] | null {
  const len = zipBytes.length;
  if (len < 22) return null; // smallest EOCD

  // EOCD is at the end of the file; scan backwards up to 65557 bytes (max
  // comment length + EOCD size) for the EOCD signature.
  let eocdOff = -1;
  const scanStart = Math.max(0, len - 65557);
  for (let i = len - 22; i >= scanStart; i--) {
    if (readUint32Le(zipBytes, i) === ZIP_END_OF_CENTRAL_DIRECTORY_SIG
      && i + 22 + readUint16Le(zipBytes, i + 20) === len) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) return null;

  // EOCD fixed fields (22 bytes), relative to eocdOff:
  //   +8  nEntries (uint16)
  //   +10 total entries (uint16)
  //   +12 cdSize (uint32)
  //   +16 cdOffset (uint32)
  const nEntries = readUint16Le(zipBytes, eocdOff + 8);
  const cdSize = readUint32Le(zipBytes, eocdOff + 12);
  const cdOffset = readUint32Le(zipBytes, eocdOff + 16);

  if (readUint16Le(zipBytes, eocdOff + 4) !== 0 || readUint16Le(zipBytes, eocdOff + 6) !== 0
    || readUint16Le(zipBytes, eocdOff + 10) !== nEntries || nEntries === 0xffff
    || cdOffset + cdSize !== eocdOff) return null;
  if (cdSize === 0 && nEntries === 0) return [];

  const entries: ZipDirectoryEntry[] = [];
  let p = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let e = 0; e < nEntries; e++) {
    if (p + 46 > cdEnd) return null; // minimum central directory header
    const sig = readUint32Le(zipBytes, p);
    if (sig !== ZIP_CENTRAL_DIRECTORY_SIG) return null;
    const nameLen = readUint16Le(zipBytes, p + 28);
    const extraLen = readUint16Le(zipBytes, p + 30);
    const commentLen = readUint16Le(zipBytes, p + 32);
    const localHeaderOffset = readUint32Le(zipBytes, p + 42);
    const nameStart = p + 46;
    const nameEnd = nameStart + nameLen;
    const extraEnd = nameEnd + extraLen;
    const commentEnd = extraEnd + commentLen;
    if (commentEnd > cdEnd) return null;
    const nameBytes = zipBytes.subarray(nameStart, nameEnd);
    const name = new TextDecoder().decode(nameBytes);
    const uncompressedSize = readUint32Le(zipBytes, p + 24);
    if (readUint16Le(zipBytes, p + 34) !== 0) return null;
    entries.push({
      name, uncompressedSize, offset: localHeaderOffset, directoryOffset: cdOffset,
      compressedSize: readUint32Le(zipBytes, p + 20), flags: readUint16Le(zipBytes, p + 8),
      method: readUint16Le(zipBytes, p + 10), crc: readUint32Le(zipBytes, p + 16),
    });
    p = commentEnd;
  }
  return p === cdEnd ? entries : null;
}

export function listZipMembers(zipBytes: Uint8Array): ZipDirectoryEntry[] {
  const dir = readZipCentralDirectory(zipBytes);
  return dir ?? [];
}

/**
 * Open a ZIP member by name. Authorization (allowlist + reserved check) is
 * bound to the unique validated central-directory entry. Identity is derived
 * from the member name and cross-checked against the caller-supplied CIK;
 * denials never call the opener.
 */
export function openZipMember<T>(
  zipBytes: Uint8Array,
  memberName: string,
  cik: string | null,
  intervalStart: string | null,
  intervalEnd: string | null,
  allowlist: Map<string, IntervalEntry>,
  reservedCiks: Set<string>,
  opener: () => T,
): { decision: GateDecision; payload: T | null } {
  const dir = readZipCentralDirectory(zipBytes);
  if (dir === null) {
    return {
      decision: { allowed: false, reason: "malformed zip directory" },
      payload: null,
    };
  }

  const matches = dir.filter((e) => e.name === memberName);
  if (matches.length !== 1) {
    return {
      decision: {
        allowed: false,
        reason: matches.length === 0 ? "member not found" : "duplicate member",
      },
      payload: null,
    };
  }

  // Derive identity from the validated directory entry name.
  const nameCik = extractCikFromName(memberName);
  if (nameCik === null) {
    return { decision: { allowed: false, reason: "unparseable member" }, payload: null };
  }

  // Cross-check caller-supplied CIK against the name-derived CIK.
  if (cik != null && cik !== nameCik) {
    return { decision: { allowed: false, reason: "CIK mismatch" }, payload: null };
  }

  const member: MemberDescriptor = {
    name: memberName,
    cik: nameCik,
    intervalStart,
    intervalEnd,
    parseable: true,
  };

  return openMember(member, allowlist, reservedCiks, opener);
}
