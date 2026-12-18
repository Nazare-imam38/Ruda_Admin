import { useEffect, useRef, useState } from "react";
import { getLandRecords } from "../../services/api";
import {
  MapPin,
  FileText,
  ChevronDown,
  Landmark,
  Ruler,
  CheckCircle,
  Download,
  X,
} from "lucide-react";
import { exportSelectedParcelKMZ } from "./exportKMZ.jsx";

const getActualKhasraNumber = (properties = {}) => {
  const candidates = [
    properties.kh,
    properties.KH,
    properties.k,
    properties.K,
    properties.khasra,
    properties.khasra_no,
    properties.khasra_id,
    properties.join_shp,
  ];

  return (
    candidates.find(
      (value) =>
        value !== undefined &&
        value !== null &&
        value !== "" &&
        String(value).trim() !== "0",
    ) ?? "N/A"
  );
};

// Names can be stored under different keys in the selected Mauza, polygon,
// and land-record response. Never invent a Mauza name from its numeric ID.
const firstMauzaName = (...sources) => {
  // Do not treat a generic `name` in an ownership row as the Mauza name;
  // it could be the owner's name.
  const keys = ["mauza_name", "mauza", "Mauza", "mauzaName", "MauzaName", "moza", "mouza"];
  for (const source of sources) {
    if (!source || typeof source !== "object" || Array.isArray(source)) continue;
    for (const key of keys) {
      const value = source[key];
      if (typeof value !== "string") continue;
      const name = value.trim();
      if (name && !/^(?:n\/?a|none|null|undefined|unknown|verified|\(verified\))$/i.test(name) && !/^\d+$/.test(name)) {
        return name;
      }
    }
  }
  return "";
};

const findSelectedMauzaName = (options, parcelProperties = {}) => {
  const candidates = Array.isArray(options) ? options : options ? [options] : [];
  const mauzaId = String(parcelProperties.mauza_id ?? "").trim();
  const selectionKey = String(parcelProperties._mauza_selection_key ?? "").trim();
  const matches = (mauza) => {
    if (selectionKey && String(mauza?._selectionKey ?? "").trim() === selectionKey) return true;
    if (!mauzaId) return false;
    return [mauza?.mauza_id, mauza?.id, mauza?.gid, mauza?._verifiedMauzaId, mauza?._unverifiedMauzaId]
      .some((id) => id !== undefined && id !== null && String(id).trim() === mauzaId);
  };
  const selected = candidates.find(matches);
  // A selected Mauza option can legitimately use `name`; only this
  // known Mauza context may use the generic key.
  return selected ? firstMauzaName(selected, { mauza_name: selected.name }) : "";
};

export default function ParcelPanel({
  parcel = null,
  isOpen = false,
  onClose = () => {},
  boundaryStatus = "verified",
  selectedMauzas = [],
}) {
  const [activeTab, setActiveTab] = useState("parcelInfo");
  const [isExportingCSV, setIsExportingCSV] = useState(false);
  const [csvExportMessage, setCsvExportMessage] = useState("");
  const [csvExportFailed, setCsvExportFailed] = useState(false);
  const csvRequestRef = useRef(null);

  // The CSV button is independent of the Ownership tab. It always fetches
  // fresh, authenticated records for the currently selected Khasra.
  const ownershipProps = parcel?.properties || {};
  const ownershipMauzaId = String(ownershipProps.mauza_id ?? "").trim();
  const ownershipGid = String(ownershipProps.gid ?? parcel?.id ?? "").trim();
  const ownershipReference = String(ownershipProps.join_shp ?? "").trim();
  // The selected Mauza's name lives in MapPage's subheader filter options.
  // Match by ID (not the first selected name) when multiple Mauzas are active.
  const selectedMauzaName = findSelectedMauzaName(selectedMauzas, ownershipProps);
  const ownershipSelectionKey = JSON.stringify([
    ownershipMauzaId,
    ownershipGid,
    ownershipReference,
    ownershipProps._layerType,
    ownershipProps._verification_status,
    boundaryStatus,
    isOpen,
  ]);
  const currentOwnershipSelection = useRef(ownershipSelectionKey);
  currentOwnershipSelection.current = ownershipSelectionKey;

  const areaAcres =
    typeof parcel?.properties?._area_acres === "number"
      ? parcel.properties._area_acres
      : null;

  const areaSqFt = areaAcres !== null ? (areaAcres * 43560).toFixed(2) : null;

  const rawLandType = parcel?.properties?.type ?? "N/A";
  const verificationStatus =
    parcel?.properties?._verification_status ??
    (boundaryStatus === "unverified" ? "unverified" : "verified");
  const isFieldVerified = verificationStatus === "verified";
  const canExportOwnershipCSV =
    isOpen &&
    ownershipProps._layerType === "khasra" &&
    verificationStatus === "verified" &&
    boundaryStatus !== "unverified" &&
    ownershipProps._verification_status === "verified" &&
    /^[1-9][0-9]*$/.test(ownershipMauzaId) &&
    /^[1-9][0-9]*$/.test(ownershipGid);

  useEffect(() => {
    // Cancel any outstanding export whenever the selected parcel changes
    // or the panel closes, preventing a stale parcel from being exported.
    csvRequestRef.current?.abort();
    csvRequestRef.current = null;
    setIsExportingCSV(false);
    setCsvExportMessage("");
    setCsvExportFailed(false);
    return () => csvRequestRef.current?.abort();
  }, [ownershipSelectionKey]);

  const handleOwnershipCSVExport = async () => {
    if (!canExportOwnershipCSV || isExportingCSV) return;

    const controller = new AbortController();
    csvRequestRef.current?.abort();
    csvRequestRef.current = controller;
    const requestedSelection = ownershipSelectionKey;
    setIsExportingCSV(true);
    setCsvExportFailed(false);
    setCsvExportMessage("");

    try {
      const result = await getLandRecords({
        mauza_id: ownershipMauzaId,
        khasra_gid: ownershipGid,
        signal: controller.signal,
      });
      if (controller.signal.aborted || currentOwnershipSelection.current !== requestedSelection) return;

      if (result.match_status !== "exact_match") {
        throw new Error("This Khasra does not have a verified ownership match to export.");
      }
      // Apply the same map/database reference guard as the Ownership tab.
      if (ownershipReference && String(result.join_shp ?? "").trim() !== ownershipReference) {
        throw new Error("The map and database Khasra references differ. Reload the parcel layer and try again.");
      }
      if (!result.owners.length) {
        throw new Error("No ownership records are available for this Khasra.");
      }

      const csv = buildOwnershipCSV(result, {
        // Prefer real names in the API, then the selected Mauza in the map
        // filter, then any name present on the clicked polygon.
        mauzaName: selectedMauzaName,
        parcelProperties: ownershipProps,
        mauzaId: ownershipMauzaId,
        khasraGid: ownershipGid,
        joinShp: ownershipReference,
      });
      const safeReference = filenameSafePart(result.join_shp || ownershipReference || ownershipGid);
      downloadOwnershipCSV(csv, `Khasra_${safeReference}_Mauza_${filenameSafePart(ownershipMauzaId)}_Ownership.csv`);
      setCsvExportMessage(`Downloaded ${result.owners.length} ownership record${result.owners.length === 1 ? "" : "s"} as CSV.`);
    } catch (error) {
      if (controller.signal.aborted || currentOwnershipSelection.current !== requestedSelection) return;
      const status = error?.response?.status;
      setCsvExportFailed(true);
      setCsvExportMessage(
        status === 401 ? "Please sign in again to export ownership records."
        : status === 403 ? "You are not authorized to export ownership records."
        : status === 404 ? "Ownership records could not be found for this Khasra."
        : error?.message || "CSV export failed. Please try again."
      );
    } finally {
      if (csvRequestRef.current === controller) {
        csvRequestRef.current = null;
        if (currentOwnershipSelection.current === requestedSelection) setIsExportingCSV(false);
      }
    }
  };

  const formatLandType = (type) => {
    if (type === "MU") return "Murabba Bandi";
    if (type === "QB") return "Qilla Bandi";
    return type || "N/A";
  };

  const parcelData = {
    khasraNo: getActualKhasraNumber(parcel?.properties || {}),

    murabbaNo:
      parcel?.properties?.m ??
      parcel?.properties?.M ??
      parcel?.properties?.murabba_no ??
      parcel?.properties?.murabba ??
      parcel?.id ??
      "N/A",

    mauza: parcel?.properties?.mauza ?? parcel?.properties?.mauza_name ?? "N/A",

    area:
      areaSqFt !== null
        ? `${Number(areaSqFt).toLocaleString()} sq ft`
        : (parcel?.properties?.area ?? parcel?.properties?.mn ?? "N/A"),

    agricultureArea:
      areaSqFt !== null ? `${Number(areaSqFt).toLocaleString()} sq ft` : "N/A",

    landType: formatLandType(rawLandType),
    parcelId: parcel?.id ?? parcel?.properties?.gid ?? "N/A",
    rthIff: parcel?.properties?.rthIff ?? "N/A",
  };

  const isMurabbaType = rawLandType === "MU";
  const isViewByKhasra = parcel?.properties?._layerType !== "murabba";
  const showMurabbaWithKhasra = isMurabbaType && isViewByKhasra;

  if (!isOpen) return null;

  return (
    <div className="absolute right-1 sm:right-3 top-16 sm:top-60 z-20 w-[calc(100vw-60px)] xs:w-80 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[calc(100vh-130px)] sm:max-h-[calc(100vh-170px)]">
      <div className="border-b border-slate-200">
        <div className="flex items-center justify-between gap-2 bg-[#0f3d2e] px-3 py-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white min-w-0">
            <MapPin className="text-white shrink-0" size={18} />
            <span className="truncate">Parcel Information</span>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-white">
            <button
              type="button"
              onClick={() =>
                exportSelectedParcelKMZ(parcel, {
                  verified: isFieldVerified,
                })
              }
              disabled={!parcel?.geometry}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-white/15 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Download selected parcel as KMZ"
              title="Download selected parcel as KMZ"
            >
              <Download size={15} />
              <span>KMZ</span>
            </button>
            <button
              type="button"
              onClick={handleOwnershipCSVExport}
              disabled={!canExportOwnershipCSV || isExportingCSV}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-white/15 px-2.5 text-[11px] font-semibold text-white transition hover:bg-white/25 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Download selected Khasra ownership records as CSV"
              title={canExportOwnershipCSV ? "Export all ownership records and API fields for this Khasra" : "Select a verified Khasra to export ownership records"}
            >
              <Download size={15} />
              <span>{isExportingCSV ? "CSV…" : "CSV"}</span>
            </button>
            <button
              type="button"
              onClick={() => onClose()}
              className="rounded-lg p-1.5 text-white transition hover:bg-white/10"
              aria-label="Close parcel panel"
            >
              <X size={19} />
            </button>
          </div>
        </div>

        {csvExportMessage && (
          <p
            role={csvExportFailed ? "alert" : "status"}
            className={`px-3 pt-2 text-xs ${csvExportFailed ? "text-red-700" : "text-green-700"}`}
          >
            {csvExportMessage}
          </p>
        )}
        <div className="flex gap-1 sm:gap-2 px-3 sm:px-4 pt-2 sm:pt-3 pb-2 sm:pb-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <TabButton
            label="Parcel Info"
            value="parcelInfo"
            active={activeTab}
            onChange={setActiveTab}
          />
          <TabButton
            label="Ownership"
            value="ownership"
            active={activeTab}
            onChange={setActiveTab}
          />
          <TabButton
            label="Land Use"
            value="landUse"
            active={activeTab}
            onChange={setActiveTab}
          />
          <TabButton
            label="Documents"
            value="documents"
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {activeTab === "parcelInfo" && (
          <>
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="flex justify-between items-center gap-4">
                {parcel?.properties?._layerType === "murabba" ? (
                  <>
                    <span className="text-slate-700 text-[12px] font-medium leading-tight">
                      Murabba No:{" "}
                      <strong className="text-slate-900">
                        {parcelData.murabbaNo}
                      </strong>
                    </span>
                    <ChevronDown
                      size={16}
                      className="text-slate-400 shrink-0"
                    />
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-6 flex-wrap min-w-0">
                      <span className="text-slate-700 text-[12px] font-medium leading-tight whitespace-nowrap">
                        Khasra No:{" "}
                        <strong className="text-slate-900">
                          {parcelData.khasraNo}
                        </strong>
                      </span>

                      {showMurabbaWithKhasra && (
                        <span className="ml-14 text-slate-700 text-[12px] font-medium leading-tight whitespace-nowrap">
                          Murabba No:{" "}
                          <strong className="text-slate-900">
                            {parcelData.murabbaNo}
                          </strong>
                        </span>
                      )}
                    </div>

                    <ChevronDown
                      size={16}
                      className="text-slate-400 shrink-0"
                    />
                  </>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4 mt-4">
                <InfoBlock label="Mauza" value={parcelData.mauza} />

                <div>
                  <p className="text-[12px] font-medium leading-tight text-slate-500 flex items-center gap-1">
                    <Ruler size={12} /> Area
                  </p>
                  <p className="text-[13px] font-semibold leading-tight text-slate-900">
                    {parcelData.area}
                  </p>
                </div>

                <div>
                  <p className="text-[12px] font-medium leading-tight text-slate-500">
                    Field Verified
                  </p>
                  <span
                    className={`text-white text-[12px] px-3 py-1 rounded-md inline-flex items-center ${
                      isFieldVerified ? "bg-green-700" : "bg-red-600"
                    }`}
                  >
                    {isFieldVerified ? "Yes" : "No"}
                  </span>
                </div>

                <div>
                  <p className="text-[12px] font-medium leading-tight text-slate-500 flex items-center gap-1">
                    <Landmark size={12} /> Agriculture
                  </p>
                  <p className="flex items-center gap-1 text-[13px] text-green-700 font-semibold leading-tight">
                    <CheckCircle size={14} /> {parcelData.agricultureArea}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 mt-4 pt-3 border-t border-slate-200">
                <div className="space-y-3">
                  <InfoBlock
                    label={
                      parcel?.properties?._layerType === "murabba"
                        ? "Sheet"
                        : "Parcel ID"
                    }
                    value={
                      parcel?.properties?._layerType === "murabba"
                        ? (parcel?.properties?.sheets ?? parcelData.parcelId)
                        : parcelData.parcelId
                    }
                  />
                </div>
                <InfoBlock
                  label="Assessment Circle"
                  value={parcelData.rthIff}
                />
              </div>
            </div>
          </>
        )}

        {activeTab === "ownership" && (
          <OwnershipDetails
            key={JSON.stringify([
              parcel?.properties?.mauza_id,
              parcel?.properties?.gid ?? parcel?.id,
              parcel?.properties?.join_shp,
              parcel?.properties?._layerType,
              verificationStatus,
              boundaryStatus,
            ])}
            parcel={parcel}
            verificationStatus={verificationStatus}
            boundaryStatus={boundaryStatus}
          />
        )}

        {activeTab === "documents" && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl divide-y">
            <DocumentLink name="Fard Document" />
            <DocumentLink name="Mutation Record" />
            <DocumentLink name="Survey Sheet" />
            <DocumentLink name="Acquisition Notice" />
          </div>
        )}
      </div>
    </div>
  );
}

function InfoBlock({ label, value }) {
  return (
    <div>
      <p className="text-[12px] font-medium leading-tight text-slate-500">
        {label}
      </p>
      <p className="text-[13px] font-semibold leading-tight text-slate-900">
        {value}
      </p>
    </div>
  );
}

function TabButton({ label, value, active, onChange }) {
  const isActive = active === value;

  return (
    <button
      onClick={() => onChange(value)}
      className={`text-[10px] sm:text-[12px] px-2 sm:px-3 py-1 sm:py-1.5 rounded-md font-semibold leading-tight transition shrink-0 ${
        isActive
          ? "bg-green-700 text-white"
          : "bg-slate-200 text-slate-700 hover:bg-slate-300"
      }`}
    >
      {label}
    </button>
  );
}

function DocumentLink({ name }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 hover:bg-slate-100 text-[12px]">
      <div className="flex items-center gap-3">
        <FileText size={16} className="text-slate-500" />
        <span className="text-slate-700">{name}</span>
      </div>

      <Download size={16} className="text-slate-400" />
    </div>
  );
}


// Format only the CNIC supplied by the server; never unmask or infer digits.
const formatCNIC = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "N/A";
  if (/[*Xx•]/.test(raw)) return raw;

  let digits = raw;
  let possiblyRounded = false;
  const scientific = raw.match(/^(\d+)(?:\.(\d+))?e\+?(\d+)$/i);
  if (scientific) {
    const number = Number(raw);
    if (!Number.isSafeInteger(number) || number < 0) return raw;
    digits = String(number);
    possiblyRounded = (scientific[1] + (scientific[2] || "")).length < 13;
  } else {
    digits = raw.replace(/[\s-]/g, "");
  }
  if (!/^\d{13}$/.test(digits)) return raw;
  const formatted = `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`;
  return possiblyRounded ? `${formatted} (verify digits)` : formatted;
};

// Export the six visible ownership columns first, followed by parcel metadata
// and every additional field returned in any owner row by the API. This does
// not invent or fetch fields that the authorized backend chose not to return.
const buildOwnershipCSV = (result, { mauzaName, parcelProperties = {}, mauzaId, khasraGid, joinShp }) => {
  const owners = result.owners;
  const shownKeys = new Set(["khasra_no", "khewat_no", "person_area", "mobileNo", "nic"]);
  const shownResponseKeys = new Set(["owners", "mauza_id", "khasra_gid", "join_shp", "match_status"]);
  // Counts are useful for UI diagnostics but were explicitly excluded from CSV.
  const isCountKey = (key) => ["ownercount", "recordcount"].includes(
    String(key).replace(/[_\s-]/g, "").toLowerCase(),
  );
  const otherResponseKeys = Object.keys(result).filter((key) =>
    !shownResponseKeys.has(key) && !isCountKey(key),
  );
  const firstPopulated = (...values) => values.find(
    (value) => value !== null && value !== undefined && String(value).trim() !== "",
  );
  const otherKeys = [...new Set(owners.flatMap((owner) => Object.keys(owner)))].filter(
    (key) => !shownKeys.has(key) && !isCountKey(key),
  );
  const csvMauzaName = (owner) =>
    firstMauzaName(owner, result, { mauza_name: mauzaName }, parcelProperties) || "N/A";
  const columns = [
    ["Khasra No.", (owner) => firstPopulated(owner.khasra_no, result.khasra_no, result.join_shp, joinShp)],
    ["Khewat No.", (owner) => owner.khewat_no],
    ["Owner Name", (owner) => [owner.first_name, owner.last_name].filter((value) => value != null && String(value).trim()).join(" ")],
    ["Person Area", (owner) => owner.person_area],
    ["Mobile No.", (owner) => owner.mobileNo],
    ["CNIC No.", (owner) => owner.nic == null || owner.nic === "" ? "" : formatCNIC(owner.nic)],
    ["Mauza", csvMauzaName],
    ["Mauza ID", () => mauzaId],
    ["Khasra GID", () => khasraGid],
    ["join_shp", () => result.join_shp ?? joinShp],
    ["Match Status", () => result.match_status],
    ["CNIC Source Value", (owner) => owner.nic],
    ...otherKeys.map((key) => [key, (owner) => owner[key]]),
    ...otherResponseKeys.map((key) => [`API ${key}`, () => result[key]]),
  ];
  const toCsvCell = (value) => {
    const text = value === undefined || value === null ? ""
      : typeof value === "object" ? JSON.stringify(value) : String(value);
    // Prevent spreadsheet formula injection in untrusted API text values.
    const safeText = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replace(/"/g, '""')}"`;
  };
  return [
    columns.map(([name]) => toCsvCell(name)).join(","),
    ...owners.map((owner) => columns.map(([, read]) => toCsvCell(read(owner))).join(",")),
  ].join("\r\n") + "\r\n";
};

const filenameSafePart = (value) =>
  String(value ?? "unknown").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "unknown";

const downloadOwnershipCSV = (csv, filename) => {
  // UTF-8 BOM helps Excel display Urdu/Unicode names correctly.
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

// Mounted only while the Ownership tab is open. The parent key resets this
// component on parcel changes, so old owners can never flash on a new parcel.
function OwnershipDetails({ parcel, verificationStatus, boundaryStatus }) {
  const props = parcel?.properties || {};
  const mauzaId = String(props.mauza_id ?? "").trim();
  const gid = String(props.gid ?? parcel?.id ?? "").trim();
  const reference = String(props.join_shp ?? "").trim();
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  let unavailable = "";
  if (!parcel || props._layerType !== "khasra") {
    unavailable = "Select a Khasra polygon to view its ownership records.";
  } else if (verificationStatus !== "verified" || boundaryStatus === "unverified" ||
             props._verification_status !== "verified") {
    unavailable = "Ownership lookup is available only for verified Khasra boundaries.";
  } else if (!/^[1-9][0-9]*$/.test(mauzaId) || !/^[1-9][0-9]*$/.test(gid)) {
    unavailable = "The selected Khasra is missing a valid Mauza ID or parcel GID.";
  }

  useEffect(() => {
    if (unavailable) return;
    const controller = new AbortController();
    let current = true;
    setResult(null);
    setError("");
    getLandRecords({ mauza_id: mauzaId, khasra_gid: gid, signal: controller.signal })
      .then((data) => {
        if (!current) return;
        // The database is authoritative, but do not display ownership if the
        // map reference and the database reference disagree.
        if (reference && String(data.join_shp ?? "").trim() !== reference) {
          setError("The map and database Khasra references differ. Reload the parcel layer and try again.");
          return;
        }
        setResult(data);
      })
      .catch((err) => {
        if (!current || controller.signal.aborted) return;
        const status = err?.response?.status;
        setError(status === 401 ? "Please sign in again to view ownership records."
          : status === 403 ? "Your account is not authorized to view ownership records."
          : status === 404 ? "The selected Khasra was not found in the ownership service, or the API is not installed."
          : "Unable to load ownership records. Please try again.");
      });
    return () => { current = false; controller.abort(); };
  }, [mauzaId, gid, reference, unavailable, attempt]);

  const messages = {
    unmatched: "Ownership records not matched. This Khasra remains visible on the map.",
    invalid_reference: "This Khasra has a missing or zero reference and requires verification.",
    no_land_records: "Land records have not been imported for this Mauza.",
    ambiguous: "Ownership mapping requires verification. No owners are assigned automatically.",
    incomplete_ownership: "Ownership identifiers or names require verification.",
  };
  const owners = result?.match_status === "exact_match" ? result.owners : [];
  const displayValue = (value) => String(value ?? "").trim() || "N/A";
  const ownerName = (owner) => displayValue(
    [owner.first_name, owner.last_name]
      .map(value => String(value ?? "").trim()).filter(Boolean).join(" ")
  );
  // Prefer the ownership record's actual khasra_no. Some API versions do
  // not return it per owner, so use the verified parcel join_shp instead.
  // This table only renders when match_status === "exact_match".
  const ownerKhasraNumber = (owner) => displayValue(
    [owner.khasra_no, result?.khasra_no, result?.join_shp, reference]
      .find(value => value !== undefined && value !== null && String(value).trim() !== "")
  );

  return (
    <section className="space-y-3" aria-label="Land ownership records">
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
        <h3 className="text-sm font-semibold text-[#0f3d2e]">Land Ownership Records</h3>
        <div className="grid grid-cols-2 gap-3">
          <InfoBlock label="Mauza" value={props.mauza ?? props.mauza_name ?? "N/A"} />
          <InfoBlock label="Mauza ID" value={mauzaId || "N/A"} />
          <InfoBlock label="Khasra No. (join_shp)" value={result?.join_shp || reference || "N/A"} />
          <InfoBlock label="Parcel ID" value={gid || "N/A"} />
        </div>
      </div>
      {unavailable ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600" role="status">{unavailable}</p>
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800" role="alert">
          <p>{error}</p>
          <button type="button" className="mt-2 rounded-md border border-red-300 px-3 py-1 font-semibold" onClick={() => { setError(""); setResult(null); setAttempt(n => n + 1); }}>Retry</button>
        </div>
      ) : !result ? (
        <p className="p-3 text-xs text-slate-600" role="status">Loading ownership records…</p>
      ) : result.match_status !== "exact_match" ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" role="status">{messages[result.match_status] || "Ownership status requires verification."}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>Exact reference match</span>
            <strong className="text-green-700">{result.owner_count ?? owners.length} ownership IDs · {owners.length} records</strong>
          </div>
          {owners.length ? (
            <div className="max-w-full overflow-x-auto rounded-xl border border-slate-200" tabIndex={0} role="region" aria-label="Ownership table, scroll horizontally to see all columns">
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    {["Khasra No.", "Khewat No.", "Owner Name", "Person Area", "Mobile No.", "CNIC No."].map(label => (
                      <th key={label} scope="col" className="px-3 py-2 whitespace-nowrap">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {owners.map((owner, index) => (
                    <tr key={`${owner.ownership_id}-${index}`} className="hover:bg-slate-50 align-top">
                      <td className="px-3 py-2 font-medium text-[#0f3d2e] whitespace-nowrap">{ownerKhasraNumber(owner)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{displayValue(owner.khewat_no)}</td>
                      <td className="px-3 py-2 min-w-[150px] break-words">{ownerName(owner)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{displayValue(owner.person_area)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{displayValue(owner.mobileNo)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatCNIC(owner.nic)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-xs text-slate-600">No ownership entries returned.</p>}
          <p className="text-[11px] text-slate-500">Scroll horizontally to view all columns</p>
          <p className="text-[11px] text-slate-500">Owner names are reported by the land-record service and are not independently verified identities.</p>
        </>
      )}
    </section>
  );
}
