import { useEffect, useMemo, useState } from "react";
import {
  getDistricts,
  getTehsils,
  getMauzaList, // light list (no geometry) -> fast dropdown
} from "../services/api";

const sortBy = (items, key) =>
  [...items].sort((a, b) =>
    String(a?.[key] ?? "")
      .trim()
      .localeCompare(String(b?.[key] ?? "").trim()),
  );

const uniqueBy = (items, key) => {
  const seen = new Set();
  return items.filter((item) => {
    const value = String(item?.[key] ?? "");
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
};

const toValue = (input) =>
  input && typeof input === "object" && "target" in input
    ? String(input.target.value ?? "")
    : String(input ?? "");

const toggleValue = (list, value) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

export default function useCadastralFilters(enabled = true) {
  const [districts, setDistricts] = useState([]);
  const [tehsils, setTehsils] = useState([]);
  const [mauzas, setMauzas] = useState([]);
  const [selectedDistrict, setSelectedDistrict] = useState([]);
  const [selectedTehsil, setSelectedTehsil] = useState([]);
  const [selectedMauza, setSelectedMauza] = useState("");
  const [viewBy, setViewBy] = useState("");
  const [loading, setLoading] = useState({
    districts: false,
    tehsils: false,
    mauzas: false,
  });
  const [errorMessage, setErrorMessage] = useState("");

  // ---- districts ----
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    (async () => {
      setLoading((s) => ({ ...s, districts: true }));
      setErrorMessage("");
      try {
        const data = await getDistricts();
        if (!cancelled) setDistricts(sortBy(data, "name"));
      } catch (error) {
        console.error("District API Error:", error);
      } finally {
        if (!cancelled) setLoading((s) => ({ ...s, districts: false }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled]);

  // ---- tehsils (for selected districts) ----
  useEffect(() => {
    if (!selectedDistrict.length) return;
    let cancelled = false;

    (async () => {
      setLoading((s) => ({ ...s, tehsils: true }));
      setErrorMessage("");
      try {
        const results = await Promise.all(
          selectedDistrict.map((id) => getTehsils(id)),
        );
        const merged = uniqueBy(results.flat(), "id");
        if (!cancelled) setTehsils(sortBy(merged, "name"));
      } catch {
        if (!cancelled) {
          setTehsils([]);
          setErrorMessage("Unable to load tehsils for the selected district.");
        }
      } finally {
        if (!cancelled) setLoading((s) => ({ ...s, tehsils: false }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedDistrict]);

  // ---- mauzas (for selected tehsils) : LIGHT list, no geometry ----
  useEffect(() => {
    if (!selectedTehsil.length) return;
    let cancelled = false;

    (async () => {
      setLoading((s) => ({ ...s, mauzas: true }));
      setErrorMessage("");
      try {
        const collections = await Promise.all(
          selectedTehsil.map((id) => getMauzaList(id)),
        );
        const list = collections
          .flatMap((c) => c.features)
          .map((f) => ({
            id: f.id,
            mauza_id: f.id,
            geometry: f.geometry,
            ...f.properties,
          }));

        const unique = uniqueBy(list, "mauza_id");
        const inSelectedDistricts = unique.filter((m) =>
          selectedDistrict.includes(String(m.dist_id ?? m.district_id ?? "")),
        );

        if (!cancelled) {
          setMauzas(
            sortBy(
              inSelectedDistricts.length ? inSelectedDistricts : unique,
              "mauza",
            ),
          );
        }
      } catch {
        if (!cancelled) {
          setMauzas([]);
          setErrorMessage("Unable to load mauzas for the selected tehsil.");
        }
      } finally {
        if (!cancelled) setLoading((s) => ({ ...s, mauzas: false }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedTehsil]);

  const firstDistrictId = selectedDistrict[0] ?? "";
  const firstTehsilId = selectedTehsil[0] ?? "";

  const selectedDistrictOption = districts.find(
    (d) => String(d.id) === String(firstDistrictId),
  );
  const selectedTehsilOption = tehsils.find(
    (t) => String(t.id) === String(firstTehsilId),
  );
  const selectedMauzaOption = mauzas.find(
    (m) => String(m.mauza_id) === String(selectedMauza),
  );

  const selectedDistrictOptions = districts.filter((d) =>
    selectedDistrict.includes(String(d.id)),
  );
  const selectedTehsilOptions = tehsils.filter((t) =>
    selectedTehsil.includes(String(t.id)),
  );

  const selectedMauzaDetails = useMemo(
    () =>
      selectedMauzaOption
        ? {
            id: selectedMauzaOption.mauza_id,
            mauza_id: selectedMauzaOption.mauza_id,
            name: selectedMauzaOption.mauza,
            mauza: selectedMauzaOption.mauza,
            tehsil: selectedTehsilOption?.name ?? selectedMauzaOption.tehsil,
            tehsil_id: selectedMauzaOption.tehsil_id,
            district:
              selectedDistrictOption?.name ?? selectedMauzaOption.district,
            dist_id: selectedMauzaOption.dist_id,
          }
        : null,
    [selectedDistrictOption, selectedMauzaOption, selectedTehsilOption],
  );

  const resetFilters = () => {
    setSelectedDistrict([]);
    setSelectedTehsil([]);
    setSelectedMauza("");
    setViewBy("");
    setTehsils([]);
    setMauzas([]);
    setErrorMessage("");
  };

  const handleDistrictChange = (input) => {
    const value = toValue(input);
    if (!value) return;
    setSelectedDistrict((prev) => toggleValue(prev, value));
    setSelectedTehsil([]);
    setSelectedMauza("");
    setViewBy("");
    setTehsils([]);
    setMauzas([]);
    setErrorMessage("");
  };

  const handleTehsilChange = (input) => {
    const value = toValue(input);
    if (!value) return;
    setSelectedTehsil((prev) => toggleValue(prev, value));
    setSelectedMauza("");
    setViewBy("");
    setMauzas([]);
    setErrorMessage("");
  };

  const handleMauzaChange = (event) => {
    const value = String(event.target.value ?? "");
    setSelectedMauza(value);
    setViewBy(value ? "khasra" : "");
  };

  const handleViewByChange = (event) => setViewBy(event.target.value);

  return {
    districts,
    tehsils,
    mauzas,
    selectedDistrict,
    selectedTehsil,
    selectedMauza,
    viewBy,
    selectedDistrictOption,
    selectedTehsilOption,
    selectedDistrictOptions,
    selectedTehsilOptions,
    selectedMauzaOption,
    selectedMauzaDetails,
    loading,
    errorMessage,
    hasSelection: Boolean(
      selectedDistrict.length || selectedTehsil.length || selectedMauza,
    ),
    handleDistrictChange,
    handleTehsilChange,
    handleMauzaChange,
    handleViewByChange,
    resetFilters,
  };
}
