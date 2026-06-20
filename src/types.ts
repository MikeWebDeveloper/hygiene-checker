export type VenuePreset = "foodToGo" | "takeaways" | "restaurants" | "all";

export type PostcodeLookup = {
  postcode: string;
  latitude: number;
  longitude: number;
  district: string | null;
  region: string | null;
  country: string | null;
};

export type ScoreBreakdown = {
  Hygiene: number | null;
  Structural: number | null;
  ConfidenceInManagement: number | null;
};

export type FsaLink = {
  rel: string;
  href: string;
};

export type Establishment = {
  FHRSID: number;
  BusinessName: string;
  BusinessType: string;
  BusinessTypeID: number;
  AddressLine1: string;
  AddressLine2: string;
  AddressLine3: string;
  AddressLine4: string;
  PostCode: string;
  LocalAuthorityName: string;
  LocalAuthorityWebSite: string;
  Distance: number | null;
  NewRatingPending: boolean;
  RatingDate: string | null;
  RatingKey: string;
  RatingValue: string;
  SchemeType: string;
  geocode: {
    longitude: string | null;
    latitude: string | null;
  };
  scores: ScoreBreakdown;
  links?: FsaLink[];
};

export type EstablishmentsResponse = {
  establishments: Establishment[];
  meta: {
    dataSource: string;
    extractDate: string;
    itemCount: number;
    returncode: string;
    totalCount: number;
    totalPages: number;
    pageSize: number;
    pageNumber: number;
  };
};

export type SearchResult = {
  lookup: PostcodeLookup;
  establishments: Establishment[];
  extractDate: string | null;
};

export type PostcodeSuggestion = string;

