import type {
  Establishment,
  EstablishmentsResponse,
  PostcodeLookup,
  SearchResult,
  VenuePreset,
} from "./types";

const FSA_BASE_URL = "https://api.ratings.food.gov.uk";
const POSTCODES_BASE_URL = "https://api.postcodes.io";

const FSA_HEADERS = {
  Accept: "application/json",
  "x-api-version": "2",
};

const BUSINESS_TYPE_IDS: Record<Exclude<VenuePreset, "all">, number[]> = {
  foodToGo: [7844, 1],
  takeaways: [7844],
  restaurants: [1],
};

type PostcodesIoResponse = {
  status: number;
  result: {
    postcode: string;
    latitude: number;
    longitude: number;
    admin_district: string | null;
    region: string | null;
    country: string | null;
  } | null;
  error?: string;
};

export async function searchNearbyEstablishments(
  rawPostcode: string,
  radiusMiles: number,
  preset: VenuePreset,
  nameFilter?: string,
  signal?: AbortSignal,
): Promise<SearchResult> {
  const lookup = await lookupPostcode(rawPostcode, signal);
  const responses = await fetchEstablishments(lookup, radiusMiles, preset, nameFilter, signal);
  const establishments = mergeAndSortEstablishments(
    responses.flatMap((response) => response.establishments ?? []),
  );

  return {
    lookup,
    establishments,
    extractDate: responses.find((response) => response.meta?.extractDate)?.meta.extractDate ?? null,
  };
}

async function lookupPostcode(rawPostcode: string, signal?: AbortSignal): Promise<PostcodeLookup> {
  const postcode = rawPostcode.trim().replace(/\s+/g, " ").toUpperCase();

  if (!postcode) {
    throw new Error("Enter a UK postcode.");
  }

  const response = await fetch(`${POSTCODES_BASE_URL}/postcodes/${encodeURIComponent(postcode)}`, {
    signal,
  });
  const payload = (await response.json()) as PostcodesIoResponse;

  if (!response.ok || !payload.result) {
    throw new Error(payload.error || "That postcode was not found.");
  }

  return {
    postcode: payload.result.postcode,
    latitude: payload.result.latitude,
    longitude: payload.result.longitude,
    district: payload.result.admin_district,
    region: payload.result.region,
    country: payload.result.country,
  };
}

async function fetchEstablishments(
  lookup: PostcodeLookup,
  radiusMiles: number,
  preset: VenuePreset,
  nameFilter?: string,
  signal?: AbortSignal,
): Promise<EstablishmentsResponse[]> {
  const businessTypeIds = preset === "all" ? [null] : BUSINESS_TYPE_IDS[preset];

  return Promise.all(
    businessTypeIds.map((businessTypeId) => {
      const url = new URL(`${FSA_BASE_URL}/Establishments`);
      url.searchParams.set("longitude", String(lookup.longitude));
      url.searchParams.set("latitude", String(lookup.latitude));
      url.searchParams.set("maxDistanceLimit", String(radiusMiles));
      url.searchParams.set("sortOptionKey", "distance");
      url.searchParams.set("pageSize", "100");
      url.searchParams.set("pageNumber", "1");

      if (businessTypeId !== null) {
        url.searchParams.set("businessTypeId", String(businessTypeId));
      }

      if (nameFilter && nameFilter.trim()) {
        url.searchParams.set("name", nameFilter.trim());
      }

      return fetch(url, { headers: FSA_HEADERS, signal }).then(async (response) => {
        if (!response.ok) {
          throw new Error("The FSA ratings service did not return results.");
        }

        return (await response.json()) as EstablishmentsResponse;
      });
    }),
  );
}

function mergeAndSortEstablishments(establishments: Establishment[]): Establishment[] {
  const unique = new Map<number, Establishment>();

  for (const establishment of establishments) {
    unique.set(establishment.FHRSID, establishment);
  }

  return Array.from(unique.values()).sort((a, b) => {
    const left = a.Distance ?? Number.POSITIVE_INFINITY;
    const right = b.Distance ?? Number.POSITIVE_INFINITY;
    return left - right || a.BusinessName.localeCompare(b.BusinessName);
  });
}

export async function autocompletePostcode(
  partial: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const query = partial.trim().toUpperCase();
  if (query.length < 2) return [];

  try {
    const response = await fetch(
      `${POSTCODES_BASE_URL}/postcodes/${encodeURIComponent(query)}/autocomplete`,
      { signal },
    );
    if (!response.ok) return [];

    const payload = (await response.json()) as {
      status: number;
      result: string[] | null;
    };
    return payload.result ?? [];
  } catch {
    return [];
  }
}
