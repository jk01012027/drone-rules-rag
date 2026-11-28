// The corpus. Pinning the eCFR date makes the index reproducible; bump it to re-ingest
// newer rules (a real deployment would run this on a schedule and re-index diffs).
export const ECFR_DATE = "2026-11-25";

export type SourceKind = "ecfr" | "uscode" | "pdf";

export interface Source {
  id: string;
  kind: SourceKind;
  title: string;
  url: string; // where we download it from
  file: string; // filename under data/raw
  publicUrl: string; // human-facing link shown in citations
}

const ecfr = (part: number, title: string): Source => ({
  id: `14cfr${part}`,
  kind: "ecfr",
  title: `14 CFR Part ${part} — ${title}`,
  url: `https://www.ecfr.gov/api/versioner/v1/full/${ECFR_DATE}/title-14.xml?part=${part}`,
  file: `14cfr${part}.xml`,
  publicUrl: `https://www.ecfr.gov/current/title-14/part-${part}`,
});

export const SOURCES: Source[] = [
  ecfr(107, "Small Unmanned Aircraft Systems"),
  ecfr(89, "Remote Identification of Unmanned Aircraft"),
  ecfr(48, "Registration and Marking Requirements for Small Unmanned Aircraft"),
  {
    id: "49usc44809",
    kind: "uscode",
    title: "49 U.S.C. § 44809 — Exception for limited recreational operations",
    url: "https://www.govinfo.gov/link/uscode/49/44809?type=usc&year=mostrecent&link-type=html",
    file: "49usc44809.html",
    publicUrl: "https://www.govinfo.gov/link/uscode/49/44809?type=usc&year=mostrecent&link-type=html",
  },
  {
    id: "ac107-2a",
    kind: "pdf",
    title: "FAA Advisory Circular 107-2A — Small UAS",
    url: "https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC_107-2A.pdf",
    file: "AC_107-2A.pdf",
    publicUrl: "https://www.faa.gov/documentLibrary/media/Advisory_Circular/AC_107-2A.pdf",
  },
];
