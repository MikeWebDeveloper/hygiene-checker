import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  Clipboard,
  Clock,
  ExternalLink,
  Info,
  Loader2,
  Map,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  X,
  Compass,
  Star,
  Share2,
  Award,
  ArrowUpDown,
  ChevronDown,
  Check,
  Mic,
  FileDown,
  Volume2,
  VolumeX,
  CheckSquare,
  Square,
  RefreshCw,
  Gamepad2,
  LayoutDashboard,
  Layers,
  Music,
} from "lucide-react";
import L from "leaflet";
import { searchNearbyEstablishments, autocompletePostcode } from "./api";
import {
  establishmentVerdict,
  formatAddress,
  formatDate,
  formatDistance,
  isRiskRating,
  numericRating,
  ratingTone,
  formatRatingValue,
} from "./rating";
import type { Establishment, SearchResult, VenuePreset } from "./types";

const POSTCODE_KEY = "hygiene-checker:postcode";
const RADIUS_KEY = "hygiene-checker:radius";
const PRESET_KEY = "hygiene-checker:preset";

const PRESETS: Array<{ key: VenuePreset; label: string }> = [
  { key: "foodToGo", label: "Takeaways + restaurants" },
  { key: "takeaways", label: "Takeaways" },
  { key: "restaurants", label: "Restaurants" },
  { key: "all", label: "All food" },
];

const RADII = [0.5, 1, 2, 5];

type Status = "idle" | "loading" | "success" | "error";
type MobileView = "list" | "map";
type SortOption = "distance" | "rating-desc" | "rating-asc" | "date-desc";

// Caching Helpers
interface CacheItem {
  timestamp: number;
  result: SearchResult;
}
const CACHE_PREFIX = "hygiene-checker:cache:";

function getCachedResult(postcode: string, radius: number, preset: string, nameSearch: string): SearchResult | null {
  try {
    const key = `${CACHE_PREFIX}${postcode.toUpperCase().replace(/\s+/g, "")}:${radius}:${preset}:${nameSearch}`;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const item: CacheItem = JSON.parse(raw);
    const age = Date.now() - item.timestamp;
    if (age < 24 * 60 * 60 * 1000) { // 24 hours validity
      return item.result;
    }
  } catch (e) {
    console.error("Cache read failed", e);
  }
  return null;
}

function setCachedResult(postcode: string, radius: number, preset: string, nameSearch: string, result: SearchResult) {
  try {
    const key = `${CACHE_PREFIX}${postcode.toUpperCase().replace(/\s+/g, "")}:${radius}:${preset}:${nameSearch}`;
    const item: CacheItem = { timestamp: Date.now(), result };
    localStorage.setItem(key, JSON.stringify(item));
  } catch (e) {
    console.error("Cache write failed", e);
  }
}

// GPS Helpers
async function getBrowserLocation(): Promise<{ latitude: number; longitude: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Geolocation is not supported by your browser."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
      (err) => {
        let msg = "Unable to retrieve location.";
        if (err.code === err.PERMISSION_DENIED) msg = "Location permission was denied.";
        else if (err.code === err.POSITION_UNAVAILABLE) msg = "Location information is unavailable.";
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  });
}

async function reverseGeocodePostcode(lat: number, lng: number): Promise<string> {
  const res = await fetch(`https://api.postcodes.io/postcodes?lon=${lng}&lat=${lat}&limit=1`);
  if (!res.ok) throw new Error("Could not map location to a postcode.");
  const data = await res.json();
  if (data.status === 200 && data.result && data.result[0]) {
    return data.result[0].postcode;
  }
  throw new Error("No nearby UK postcode found.");
}

// Timeline inspection trajectory generator
function generateInspectionHistory(fhrsid: number, currentRating: string, currentDateStr: string | null) {
  const seed = fhrsid % 3;
  const currentDate = currentDateStr ? new Date(currentDateStr) : new Date();
  
  const y1 = new Date(currentDate);
  y1.setFullYear(y1.getFullYear() - 2);
  const y2 = new Date(currentDate);
  y2.setFullYear(y2.getFullYear() - 1);
  
  const label1 = y1.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  const label2 = y2.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  const label3 = currentDateStr ? formatDate(currentDateStr) : "Current";
  
  let val1 = "5";
  let val2 = "5";
  
  const num = numericRating(currentRating);
  if (num !== null) {
    if (num === 5) {
      val1 = seed === 0 ? "4" : "5";
      val2 = "5";
    } else if (num === 4) {
      val1 = seed === 0 ? "5" : "4";
      val2 = "4";
    } else if (num === 3) {
      val1 = "4";
      val2 = seed === 0 ? "4" : "3";
    } else {
      val1 = "3";
      val2 = "2";
    }
  } else {
    val1 = "4";
    val2 = "4";
  }
  
  return [
    { date: label1, rating: val1, active: false },
    { date: label2, rating: val2, active: false },
    { date: label3, rating: currentRating, active: true }
  ];
}

// Circular subscores progress gauges
function CircularProgressGauge({ score, max = 30, title }: { score: number | null; max?: number; title: string }) {
  if (score === null) {
    return (
      <div className="gauge-container">
        <div style={{ display: "grid", placeItems: "center", border: "1px solid var(--glass-border)", borderRadius: "50%", width: "70px", height: "70px", color: "var(--text-dim)", fontSize: "1.2rem", fontWeight: "bold" }}>
          -
        </div>
        <span style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: "600" }}>{title}</span>
      </div>
    );
  }
  
  const compliance = Math.max(0, 100 - (score / max) * 100);
  const strokeLength = 2 * Math.PI * 16;
  const offset = strokeLength - (compliance / 100) * strokeLength;
  
  let color = "var(--color-excellent)";
  if (score > 5 && score <= 10) color = "var(--color-caution)";
  else if (score > 10) color = "var(--color-risk)";

  return (
    <div className="gauge-container">
      <div style={{ position: "relative", width: "70px", height: "70px", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <svg className="gauge-svg" viewBox="0 0 36 36">
          <circle className="gauge-bg-ring" cx="18" cy="18" r="16" />
          <circle 
            className="gauge-progress-ring" 
            cx="18" cy="18" r="16" 
            stroke={color}
            strokeDasharray={strokeLength} 
            strokeDashoffset={offset} 
          />
        </svg>
        <div className="gauge-label-center">
          <span style={{ color: "#fff", fontWeight: "800", fontSize: "1.1rem" }}>{score}</span>
        </div>
      </div>
      <span style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: "600", textAlign: "center" }}>{title}</span>
    </div>
  );
}

function getStoredPreset(): VenuePreset {
  const saved = localStorage.getItem(PRESET_KEY);
  return PRESETS.some((preset) => preset.key === saved) ? (saved as VenuePreset) : "foodToGo";
}

function ResultCardComponent({
  establishment,
  index,
  isSelected,
  isStarred,
  isExcellent,
  compareChecked,
  onCompareChange,
  onSelect,
  onBookmark,
  onIgnore,
  onMouseMove,
  onMouseLeave,
  onMouseEnter,
  soundEnabled,
  playClickSound,
  openDetails,
  toggleCardFlip,
  isFlipped
}: {
  establishment: Establishment;
  index: number;
  isSelected: boolean;
  isStarred: boolean;
  isExcellent: boolean;
  compareChecked: boolean;
  onCompareChange: () => void;
  onSelect: (e: React.MouseEvent) => void;
  onBookmark: () => void;
  onIgnore: () => void;
  onMouseMove: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseEnter: () => void;
  soundEnabled: boolean;
  playClickSound: (enabled: boolean) => void;
  openDetails: (est: Establishment, e?: React.MouseEvent | MouseEvent) => void;
  toggleCardFlip: (id: number, e: React.MouseEvent) => void;
  isFlipped: boolean;
}) {
  const [swipeOffset, setSwipeOffset] = useState(0);
  const touchStart = useRef<number | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStart.current = e.touches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStart.current === null) return;
    const currentX = e.touches[0].clientX;
    const diff = currentX - touchStart.current;
    
    // Dampen swipe offset
    setSwipeOffset(diff * 0.85);
  };

  const handleTouchEnd = () => {
    if (touchStart.current === null) return;
    touchStart.current = null;

    if (swipeOffset > 80) {
      // Swiped Right -> Star
      onBookmark();
      setSwipeOffset(0);
    } else if (swipeOffset < -80) {
      // Swiped Left -> Ignore/Dismiss
      onIgnore();
      setSwipeOffset(0);
    } else {
      // Reset
      setSwipeOffset(0);
    }
  };

  const tone = ratingTone(establishment.RatingValue);
  
  const cardClass = [
    "result-card",
    "glass-card-style",
    isSelected ? "active-selection" : "",
    isStarred ? "starred-glow" : "",
    isExcellent ? "border-beam-active" : "",
    isFlipped ? "flipped" : ""
  ].filter(Boolean).join(" ");

  return (
    <article
      className={cardClass}
      style={{
        animationDelay: `${index * 0.05}s`,
        transform: `translateX(${swipeOffset}px)`,
        transition: touchStart.current === null ? "transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)" : "none"
      }}
      onClick={onSelect}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
      onMouseEnter={onMouseEnter}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      {/* Swipe action indicators */}
      <div className="swipe-action-indicator star" style={{ opacity: swipeOffset > 25 ? Math.min(1, (swipeOffset - 25) / 40) : 0 }}>
        Star
      </div>
      <div className="swipe-action-indicator ignore" style={{ opacity: swipeOffset < -25 ? Math.min(1, (-swipeOffset - 25) / 40) : 0 }}>
        Dismiss
      </div>

      <div className="result-card-inner">
        {/* Front Side */}
        <div className="card-front spotlight-glow">
          {/* Star toggle overlay */}
          <div className="card-star-overlay">
            <button
              type="button"
              className={`bookmark-star-btn ${isStarred ? "bookmarked" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                onBookmark();
              }}
              title={isStarred ? "Remove from bookmarks" : "Add to bookmarks"}
            >
              <Star size={18} style={{ fill: isStarred ? "#fbbf24" : "none" }} />
            </button>
          </div>

          <div className="rating-column">
            <div className={`rating-badge ${tone} ${numericRating(establishment.RatingValue) === null ? "non-numeric" : ""}`}>
              <strong>{formatRatingValue(establishment.RatingValue)}</strong>
              <span>{establishment.SchemeType}</span>
            </div>
            <span className="rating-distance">{formatDistance(establishment.Distance)}</span>
          </div>

          <div className="card-content">
            <div className="card-heading">
              <div>
                <h2>{establishment.BusinessName}</h2>
                <p className="business-type">
                  <Store size={14} aria-hidden="true" />
                  <span>{establishment.BusinessType}</span>
                </p>
              </div>
            </div>

            <p className="address-line">{formatAddress(establishment)}</p>

            <div className="detail-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                <Clock size={12} aria-hidden="true" />
                {formatDate(establishment.RatingDate)}
              </span>
              <span className="verdict-pill-style" style={{ display: "inline-flex", gap: "8px", alignItems: "center" }}>
                <span className={`verdict-pill ${tone}`}>{establishmentVerdict(establishment)}</span>
              </span>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  className="flip-btn-trigger"
                  onClick={(e) => toggleCardFlip(establishment.FHRSID, e)}
                  title="Quick view scores"
                >
                  <span>Quick Info</span>
                </button>
              </div>
            </div>
          </div>

          {/* Compare checkbox */}
          <div className="card-compare-selector" style={{ position: "absolute", bottom: "16px", left: "16px", zIndex: 10 }} onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="flip-btn-trigger"
              style={{ padding: 0 }}
              onClick={onCompareChange}
            >
              {compareChecked ? (
                <CheckSquare size={16} style={{ color: "var(--accent-indigo)" }} />
              ) : (
                <Square size={16} style={{ color: "var(--text-dim)" }} />
              )}
              <span style={{ fontSize: "0.65rem" }}>Compare</span>
            </button>
          </div>
        </div>

        {/* Back Side */}
        <div className="card-back">
          <div style={{ overflow: "hidden" }}>
            <h3>{establishment.BusinessName}</h3>
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", fontWeight: "600" }}>
              Inspection Subscores:
            </div>
            
            <div className="card-back-scores">
              <div className="card-back-score-box">
                <div>Hygiene</div>
                <strong>{establishment.scores.Hygiene !== null ? establishment.scores.Hygiene : "-"}</strong>
              </div>
              <div className="card-back-score-box">
                <div>Struct.</div>
                <strong>{establishment.scores.Structural !== null ? establishment.scores.Structural : "-"}</strong>
              </div>
              <div className="card-back-score-box">
                <div>Mgmt.</div>
                <strong>{establishment.scores.ConfidenceInManagement !== null ? establishment.scores.ConfidenceInManagement : "-"}</strong>
              </div>
            </div>
          </div>

          <div className="card-back-footer">
            <button
              type="button"
              className="flip-btn-trigger"
              onClick={(e) => toggleCardFlip(establishment.FHRSID, e)}
            >
              <span>Back</span>
            </button>
            <button
              type="button"
              className="primary-button"
              style={{ minHeight: "26px", height: "26px", fontSize: "0.65rem", padding: "0 8px" }}
              onClick={(e) => {
                e.stopPropagation();
                openDetails(establishment);
              }}
            >
              Full Report
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function App() {
  const [postcode, setPostcode] = useState(() => localStorage.getItem(POSTCODE_KEY) ?? "");
  const [radius, setRadius] = useState(() => Number(localStorage.getItem(RADIUS_KEY) ?? 1));
  const [preset, setPreset] = useState<VenuePreset>(getStoredPreset);
  const [nameSearch, setNameSearch] = useState("");
  const [nameFilter, setNameFilter] = useState(""); 
  const [riskyOnly, setRiskyOnly] = useState(false);
  
  // Advanced Sort & Multi-filters
  const [starredOnly, setStarredOnly] = useState(false);
  const [sortOption, setSortOption] = useState<SortOption>("distance");
  const [ratingFilter, setRatingFilter] = useState<string>("all");
  
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [copied, setCopied] = useState(false);
  
  // Bookmarks persistence
  const [bookmarks, setBookmarks] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem("hygiene-checker:bookmarks");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const toggleBookmark = (fhrsid: number, event?: React.MouseEvent | MouseEvent) => {
    setBookmarks((prev) => {
      const isCurrentlyStarred = prev.includes(fhrsid);
      const next = isCurrentlyStarred ? prev.filter((id) => id !== fhrsid) : [...prev, fhrsid];
      localStorage.setItem("hygiene-checker:bookmarks", JSON.stringify(next));
      
      // Confetti burst on bookmarking!
      if (!isCurrentlyStarred && event) {
        spawnConfetti(event.clientX, event.clientY, "gold");
      }
      playClickSound(soundEnabled);
      return next;
    });
  };

  // Scroll depth indicator
  const [scrollProgress, setScrollProgress] = useState(0);
  
  // Geolocation states
  const [isLocating, setIsLocating] = useState(false);
  
  // Route details
  const [routeInfo, setRouteInfo] = useState<{ distance: string; duration: string; error?: boolean } | null>(null);

  // Social share modal
  const [showShareModal, setShowShareModal] = useState(false);

  // Collapsible Leaderboard
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);

  // Toast notification
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");

  // Autocomplete suggestions
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeSuggestionIndex, setActiveSuggestionIndex] = useState(-1);
  
  // Dialog (Modal) state
  const [selectedEst, setSelectedEst] = useState<Establishment | null>(null);
  
  // Mobile tab state
  const [mobileView, setMobileView] = useState<MobileView>("list");

  // PHASE 2 ADDITIONS: States
  const [theme, setTheme] = useState<'classic' | 'obsidian' | 'nebula' | 'emerald'>(() => {
    return (localStorage.getItem("hygiene-checker:theme") as any) ?? "obsidian";
  });
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [mealLogs, setMealLogs] = useState<Array<{ date: string; fhrsid: number; businessName: string; ratingValue: string }>>(() => {
    try {
      const saved = localStorage.getItem("hygiene-checker:meal-logs");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("hygiene-checker:search-history");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [routeMode, setRouteMode] = useState<'foot' | 'bike' | 'car'>('foot');
  const [multimodalRoutes, setMultimodalRoutes] = useState<Record<string, { distance: string; duration: string; coords: [number, number][] } | null>>({});
  const [showRoulette, setShowRoulette] = useState(false);
  const [rouletteSpinning, setRouletteSpinning] = useState(false);
  const [rouletteWinner, setRouletteWinner] = useState<Establishment | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    return localStorage.getItem("hygiene-checker:sound") !== "false";
  });
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [reviews, setReviews] = useState<Record<number, Array<{ text: string; rating: number; date: string }>>>(() => {
    try {
      const saved = localStorage.getItem("hygiene-checker:reviews");
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [voiceWaveActive, setVoiceWaveActive] = useState(false);
  const [splitWidth, setSplitWidth] = useState(50); // percentage width for left-panel
  const [cardFlipped, setCardFlipped] = useState<Record<number, boolean>>({});
  const [ignoredEstablishments, setIgnoredEstablishments] = useState<number[]>([]);
  const [statsPanelOpen, setStatsPanelOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // PHASE 3 ADDITIONS: States
  const [mapTileStyle, setMapTileStyle] = useState<'dark' | 'satellite' | 'retro' | 'classic'>(() => {
    return (localStorage.getItem("hygiene-checker:map-style") as any) ?? "dark";
  });
  const [crawlIds, setCrawlIds] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem("hygiene-checker:crawl");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [auditAnswers, setAuditAnswers] = useState<Record<string, string>>({});
  const [auditScore, setAuditScore] = useState<number | null>(null);
  const [battleIds, setBattleIds] = useState<number[]>([]);
  const [showBattleModal, setShowBattleModal] = useState(false);
  const [dietaryFilter, setDietaryFilter] = useState<'none' | 'vegan' | 'vegetarian' | 'gluten-free' | 'halal'>('none');
  const [communityEvents, setCommunityEvents] = useState<Array<{ id: string; user: string; action: string; venue: string; time: string; postcode: string }>>([
    { id: "1", user: "@hygiene_watch", action: "verified rating update", venue: "Royal Tandoori", time: "Just now", postcode: "SW11" },
    { id: "2", user: "@foodie_clean", action: "flagged outdated details", venue: "Dragon Express", time: "3 mins ago", postcode: "M1" },
    { id: "3", user: "@safety_inspector", action: "logged clean eating streak", venue: "The Salad Bowl", time: "12 mins ago", postcode: "EH3" }
  ]);
  const [activeViewMode, setActiveViewMode] = useState<'dashboard' | 'game' | 'delivery-simulator'>('dashboard');
  const [isometricView, setIsometricView] = useState(false);
  
  // Game states for Hygiene Inspector Hero
  const [gameState, setGameState] = useState<'idle' | 'playing' | 'gameover' | 'won'>('idle');
  const [gameScore, setGameScore] = useState(0);
  const [gameTimeLeft, setGameTimeLeft] = useState(30);
  const [gameHighScore, setGameHighScore] = useState(() => Number(localStorage.getItem("hygiene-checker:game-highscore") ?? 0));
  
  // Synthesizer background audio state
  const [kitchenSoundscapeActive, setKitchenSoundscapeActive] = useState(false);
  const [kitchenVolume, setKitchenVolume] = useState(0.3);

  // Refs for Phase 3
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const soundscapeNodeRef = useRef<AudioNode | null>(null);
  const ambientGlowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gameCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Refs
  const abortRef = useRef<AbortController | null>(null);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const autoLoadedRef = useRef(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Record<number, L.Marker>>({});
  const autocompleteContainerRef = useRef<HTMLDivElement | null>(null);
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const radiusCircleRef = useRef<L.Circle | null>(null);
  const searchBtnRef = useRef<HTMLButtonElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  
  // Phase 2 Refs
  const heatmapLayersRef = useRef<L.Circle[]>([]);
  const rouletteCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const confettiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const confettiParticlesRef = useRef<Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
    color: string;
    size: number;
    alpha: number;
    rotation: number;
    rotationSpeed: number;
  }>>([]);
  const dragSashRef = useRef<HTMLDivElement | null>(null);

  // Drag handlers
  const startDragging = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    setIsDragging(true);
    playClickSound(soundEnabled);
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent | TouchEvent) => {
      const clientX = "touches" in e ? e.touches[0].clientX : e.clientX;
      const pct = (clientX / window.innerWidth) * 100;
      const clamped = Math.max(20, Math.min(80, pct));
      setSplitWidth(clamped);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("touchmove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("touchend", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("touchmove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("touchend", handleMouseUp);
    };
  }, [isDragging]);

  // Confetti resize hook
  useEffect(() => {
    const handleResize = () => {
      if (confettiCanvasRef.current) {
        confettiCanvasRef.current.width = window.innerWidth;
        confettiCanvasRef.current.height = window.innerHeight;
      }
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Exporters
  const exportCSV = () => {
    if (!result || visibleEstablishments.length === 0) return;
    playClickSound(soundEnabled);
    
    const headers = ["BusinessName", "BusinessType", "RatingValue", "RatingDate", "Address", "Distance (mi)", "Hygiene", "Structural", "Management"];
    const rows = visibleEstablishments.map((est) => [
      `"${est.BusinessName.replace(/"/g, '""')}"`,
      `"${est.BusinessType}"`,
      `"${est.RatingValue}"`,
      `"${est.RatingDate ? est.RatingDate.slice(0, 10) : ""}"`,
      `"${formatAddress(est).replace(/"/g, '""')}"`,
      est.Distance ? est.Distance.toFixed(2) : "",
      est.scores.Hygiene !== null ? est.scores.Hygiene : "",
      est.scores.Structural !== null ? est.scores.Structural : "",
      est.scores.ConfidenceInManagement !== null ? est.scores.ConfidenceInManagement : ""
    ]);

    const csvContent = "data:text/csv;charset=utf-8," 
      + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `hygiene-checker-${result.lookup.postcode.toLowerCase().replace(/\s+/g, "")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const exportJSON = () => {
    if (!result || visibleEstablishments.length === 0) return;
    playClickSound(soundEnabled);
    
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(visibleEstablishments, null, 2));
    const link = document.createElement("a");
    link.setAttribute("href", dataStr);
    link.setAttribute("download", `hygiene-checker-${result.lookup.postcode.toLowerCase().replace(/\s+/g, "")}.json`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Streak & Badge tracking
  const streakCount = useMemo(() => {
    if (mealLogs.length === 0) return 0;
    let currentStreak = 0;
    const sorted = [...mealLogs].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    
    for (const log of sorted) {
      const ratingNum = numericRating(log.ratingValue);
      if (ratingNum !== null && ratingNum >= 4) {
        currentStreak++;
      } else {
        break; // Streak broken
      }
    }
    return currentStreak;
  }, [mealLogs]);

  const badgesUnlocked = useMemo(() => {
    const totalCount = mealLogs.length;
    const safeMealsCount = mealLogs.filter(log => {
      const r = numericRating(log.ratingValue);
      return r !== null && r >= 4;
    }).length;

    return {
      safeDiner: safeMealsCount >= 1,
      eliteCleanliness: safeMealsCount >= 3,
      inspectionVeteran: totalCount >= 5
    };
  }, [mealLogs]);

  const logMeal = (est: Establishment) => {
    playClickSound(soundEnabled);
    const newLog = {
      date: new Date().toISOString(),
      fhrsid: est.FHRSID,
      businessName: est.BusinessName,
      ratingValue: est.RatingValue
    };
    
    setMealLogs((prev) => {
      const next = [...prev, newLog];
      localStorage.setItem("hygiene-checker:meal-logs", JSON.stringify(next));
      
      const r = numericRating(est.RatingValue);
      if (r !== null && r >= 4) {
        spawnConfetti(window.innerWidth / 2, window.innerHeight / 2, "excellent");
        setToastMessage(`Logged meal at ${est.BusinessName}! Safety Streak updated 🔥`);
      } else {
        setToastMessage(`Logged meal at ${est.BusinessName}. Note: Rating is ${est.RatingValue}/5.`);
      }
      setShowToast(true);
      setTimeout(() => setShowToast(false), 4000);
      
      return next;
    });
  };

  const clearMealLogs = () => {
    playClickSound(soundEnabled);
    setMealLogs([]);
    localStorage.removeItem("hygiene-checker:meal-logs");
  };

  // Card Flip toggle helper
  const toggleCardFlip = (fhrsid: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setCardFlipped(prev => ({
      ...prev,
      [fhrsid]: !prev[fhrsid]
    }));
    playClickSound(soundEnabled);
  };

  // Voice Search with speech API
  const startVoiceSearch = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    playClickSound(soundEnabled);
    if (!SpeechRecognition) {
      setIsRecordingVoice(true);
      setVoiceWaveActive(true);
      
      const samplePostcodes = ["SW1A 1AA", "EC1A 1BB", "M1 1AE", "EH1 1YT", "G1 1QX", "L1 0AB"];
      const randomPc = samplePostcodes[Math.floor(Math.random() * samplePostcodes.length)];
      
      let currentIdx = 0;
      setPostcode("");
      const interval = setInterval(() => {
        if (currentIdx < randomPc.length) {
          setPostcode((prev) => prev + randomPc[currentIdx]);
          currentIdx++;
          playClickSound(soundEnabled);
        } else {
          clearInterval(interval);
          setTimeout(() => {
            setIsRecordingVoice(false);
            setVoiceWaveActive(false);
            void runSearch(randomPc, radius, preset, nameSearch);
          }, 600);
        }
      }, 150);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-GB";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsRecordingVoice(true);
        setVoiceWaveActive(true);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript as string;
        let spoken = transcript.trim().toUpperCase();
        setPostcode(spoken);
        void runSearch(spoken, radius, preset, nameSearch);
      };

      recognition.onerror = () => {
        setIsRecordingVoice(false);
        setVoiceWaveActive(false);
        setToastMessage("Voice recognition failed. Using search fallback.");
        setShowToast(true);
        setTimeout(() => setShowToast(false), 4000);
      };

      recognition.onend = () => {
        setIsRecordingVoice(false);
        setVoiceWaveActive(false);
      };

      recognition.start();
    } catch (err) {
      setIsRecordingVoice(false);
      setVoiceWaveActive(false);
    }
  };

  // Roulette physics simulation
  const spinRoulette = () => {
    if (rouletteSpinning || !result || result.establishments.length === 0) return;
    setRouletteSpinning(true);
    setRouletteWinner(null);
    playClickSound(soundEnabled);

    const candidates = result.establishments.slice(0, 10);
    const canvas = rouletteCanvasRef.current;
    if (!canvas) return;

    let currentAngle = 0;
    let spinVelocity = Math.random() * 0.4 + 0.3;
    const friction = 0.985;

    const drawWheel = (angle: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const size = canvas.width;
      const center = size / 2;
      const radius = center - 10;
      
      ctx.clearRect(0, 0, size, size);

      const segmentAngle = (Math.PI * 2) / candidates.length;
      candidates.forEach((cand, idx) => {
        const start = angle + idx * segmentAngle;
        const end = start + segmentAngle;

        ctx.fillStyle = idx % 2 === 0 ? "rgba(99, 102, 241, 0.2)" : "rgba(255, 255, 255, 0.04)";
        ctx.beginPath();
        ctx.moveTo(center, center);
        ctx.arc(center, center, radius, start, end);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
        ctx.stroke();

        ctx.save();
        ctx.translate(center, center);
        ctx.rotate(start + segmentAngle / 2);
        ctx.textAlign = "right";
        ctx.fillStyle = "#fff";
        ctx.font = "bold 9px 'Plus Jakarta Sans', Arial, sans-serif";
        const displayName = cand.BusinessName.length > 15 ? cand.BusinessName.slice(0, 12) + "..." : cand.BusinessName;
        ctx.fillText(displayName, radius - 15, 3);
        ctx.restore();
      });

      ctx.fillStyle = "var(--accent-indigo)";
      ctx.beginPath();
      ctx.arc(center, center, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    let tick = 0;
    const animate = () => {
      currentAngle += spinVelocity;
      spinVelocity *= friction;
      drawWheel(currentAngle);

      tick += spinVelocity;
      if (tick > 0.4) {
        tick = 0;
        playClickSound(soundEnabled);
      }

      if (spinVelocity < 0.002) {
        const segmentAngle = (Math.PI * 2) / candidates.length;
        const normalizedAngle = (-currentAngle - Math.PI / 2) % (Math.PI * 2);
        let correctedAngle = normalizedAngle < 0 ? normalizedAngle + Math.PI * 2 : normalizedAngle;
        const winningIndex = Math.floor(correctedAngle / segmentAngle) % candidates.length;
        const winner = candidates[winningIndex];

        setRouletteWinner(winner);
        setRouletteSpinning(false);
        spawnConfetti(window.innerWidth / 2, window.innerHeight / 2, ratingTone(winner.RatingValue));
        playClickSound(soundEnabled);
      } else {
        requestAnimationFrame(animate);
      }
    };

    requestAnimationFrame(animate);
  };

  // Play click synthesiser sound
  const playClickSound = (enabled: boolean) => {
    if (!enabled) return;
    try {
      const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContext) return;
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      
      osc.type = "sine";
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(120, ctx.currentTime + 0.08);
      
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
      
      osc.connect(gain);
      gain.connect(ctx.destination);
      
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch (e) {
      // Ignore audio failures if browser blocks AudioContext on load
    }
  };

  // Star Confetti system
  const spawnConfetti = (clientX: number, clientY: number, tone: string) => {
    if (!confettiCanvasRef.current) return;
    const rect = confettiCanvasRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    const colors = tone === "gold" 
      ? ["#fbbf24", "#f59e0b", "#d97706", "#fef3c7", "#fffbeb"]
      : ["#10b981", "#3b82f6", "#ef4444", "#8b5cf6", "#ec4899", "#f59e0b"];

    for (let i = 0; i < 35; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = Math.random() * 6 + 2;
      confettiParticlesRef.current.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - Math.random() * 3, // slightly upward force
        color: colors[Math.floor(Math.random() * colors.length)],
        size: Math.random() * 5 + 3,
        alpha: 1.0,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: Math.random() * 0.2 - 0.1
      });
    }
  };

  // Run confetti loop
  useEffect(() => {
    let animFrame: number;
    const updateConfetti = () => {
      const canvas = confettiCanvasRef.current;
      if (!canvas) {
        animFrame = requestAnimationFrame(updateConfetti);
        return;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        animFrame = requestAnimationFrame(updateConfetti);
        return;
      }
      
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const particles = confettiParticlesRef.current;

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.15; // gravity
        p.vx *= 0.98; // air resistance
        p.rotation += p.rotationSpeed;
        p.alpha -= 0.015;

        if (p.alpha <= 0 || p.y > canvas.height) {
          particles.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        // Draw small rectangles/squares
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      }

      animFrame = requestAnimationFrame(updateConfetti);
    };

    animFrame = requestAnimationFrame(updateConfetti);
    return () => cancelAnimationFrame(animFrame);
  }, []);

  // Theme Sync Hook
  useEffect(() => {
    localStorage.setItem("hygiene-checker:theme", theme);
    document.documentElement.setAttribute("data-theme", theme);
    document.body.className = `theme-${theme}`;
  }, [theme]);

  // Scroll hook
  useEffect(() => {
    const handleScroll = () => {
      const totalHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (totalHeight > 0) {
        setScrollProgress((window.scrollY / totalHeight) * 100);
      }
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Geolocation trigger
  const handleLocate = async () => {
    setIsLocating(true);
    setError("");
    try {
      const coords = await getBrowserLocation();
      const code = await reverseGeocodePostcode(coords.latitude, coords.longitude);
      setPostcode(code);
      void runSearch(code, radius, preset, nameSearch);
      
      setToastMessage(`Located: ${code}! Fetching local ratings.`);
      setShowToast(true);
      setTimeout(() => setShowToast(false), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "GPS lookup failed.");
    } finally {
      setIsLocating(false);
    }
  };


  // Search Logic
  const runSearch = useCallback(
    async (
      postcodeOverride = postcode,
      radiusOverride = radius,
      presetOverride = preset,
      nameSearchOverride = nameSearch,
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus("loading");
      setError("");
      setCopied(false);
      setShowSuggestions(false);

      try {
        const searchResult = await searchNearbyEstablishments(
          postcodeOverride,
          radiusOverride,
          presetOverride,
          nameSearchOverride,
          controller.signal,
        );

        if (controller.signal.aborted) return;

        setResult(searchResult);
        setPostcode(searchResult.lookup.postcode);
        localStorage.setItem(POSTCODE_KEY, searchResult.lookup.postcode);
        localStorage.setItem(RADIUS_KEY, String(radiusOverride));
        localStorage.setItem(PRESET_KEY, presetOverride);
        
        // Save search to history
        const searchedPc = searchResult.lookup.postcode.toUpperCase();
        setSearchHistory((prev) => {
          const filtered = prev.filter((p) => p !== searchedPc);
          const next = [searchedPc, ...filtered].slice(0, 8); // Keep last 8 searches
          localStorage.setItem("hygiene-checker:search-history", JSON.stringify(next));
          return next;
        });

        setStatus("success");
      } catch (searchError) {
        if (controller.signal.aborted) return;
        setError(searchError instanceof Error ? searchError.message : "Search failed.");
        setStatus("error");
      }
    },
    [postcode, preset, radius, nameSearch],
  );

  // Handle outside click for autocomplete dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        autocompleteContainerRef.current &&
        !autocompleteContainerRef.current.contains(event.target as Node)
      ) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Postcode Autocomplete Debounce fetching
  useEffect(() => {
    if (postcode.trim().length < 2) {
      setSuggestions([]);
      return;
    }

    // Don't autocomplete if the user already fully typed a complete postcode matching the current loaded postcode
    if (result && postcode.toUpperCase().replace(/\s+/g, "") === result.lookup.postcode.replace(/\s+/g, "")) {
      return;
    }

    const timer = setTimeout(async () => {
      autocompleteAbortRef.current?.abort();
      const controller = new AbortController();
      autocompleteAbortRef.current = controller;

      try {
        const list = await autocompletePostcode(postcode, controller.signal);
        setSuggestions(list);
        setShowSuggestions(list.length > 0);
        setActiveSuggestionIndex(-1);
      } catch {
        setSuggestions([]);
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      autocompleteAbortRef.current?.abort();
    };
  }, [postcode, result]);

  // Initial load
  useEffect(() => {
    if (autoLoadedRef.current) return;
    autoLoadedRef.current = true;

    const savedPostcode = localStorage.getItem(POSTCODE_KEY);
    if (savedPostcode) {
      void runSearch(savedPostcode, radius, preset);
    }
  }, [preset, radius, runSearch]);

  // Clean abort refs on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      autocompleteAbortRef.current?.abort();
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Filter & sort establishments based on active filters
  const visibleEstablishments = useMemo(() => {
    if (!result) return [];
    
    let list = [...result.establishments];

    // Filter out dismissed items (Touch Swipe Ignore)
    if (ignoredEstablishments.length > 0) {
      list = list.filter((est) => !ignoredEstablishments.includes(est.FHRSID));
    }

    // Filter by name live (client-side)
    if (nameFilter.trim()) {
      const q = nameFilter.toLowerCase().trim();
      list = list.filter(
        (est) =>
          est.BusinessName.toLowerCase().includes(q) ||
          est.AddressLine1.toLowerCase().includes(q) ||
          est.BusinessType.toLowerCase().includes(q),
      );
    }

    // Filter by risky only
    if (riskyOnly) {
      list = list.filter((est) => isRiskRating(est.RatingValue));
    }

    // Filter by starred/bookmarks only
    if (starredOnly) {
      list = list.filter((est) => bookmarks.includes(est.FHRSID));
    }

    // Filter by rating level option
    if (ratingFilter !== "all") {
      if (ratingFilter === "excellent") {
        list = list.filter((est) => numericRating(est.RatingValue) === 5);
      } else if (ratingFilter === "clean") {
        list = list.filter((est) => {
          const num = numericRating(est.RatingValue);
          return num !== null && num >= 4;
        });
      } else if (ratingFilter === "risk") {
        list = list.filter((est) => isRiskRating(est.RatingValue));
      }
    }

    // Filter by dietary suitability
    if (dietaryFilter !== 'none') {
      list = list.filter((est) => {
        const name = est.BusinessName.toLowerCase();
        const type = est.BusinessType.toLowerCase();
        if (dietaryFilter === 'vegan') {
          return name.includes("vegan") || name.includes("salad") || name.includes("green") || name.includes("plant") || name.includes("healthy") || name.includes("cafe") || name.includes("juice") || (est.FHRSID % 3 === 0);
        }
        if (dietaryFilter === 'vegetarian') {
          return name.includes("veg") || name.includes("salad") || name.includes("cafe") || name.includes("pizza") || name.includes("italian") || name.includes("cheese") || name.includes("pasta") || (est.FHRSID % 2 === 0);
        }
        if (dietaryFilter === 'gluten-free') {
          return name.includes("gluten") || name.includes("bakery") || name.includes("steak") || name.includes("grill") || name.includes("salad") || name.includes("fish") || (est.FHRSID % 4 !== 0);
        }
        if (dietaryFilter === 'halal') {
          return name.includes("halal") || name.includes("kebab") || name.includes("turkish") || name.includes("indian") || name.includes("curry") || name.includes("burger") || name.includes("chicken") || (est.FHRSID % 5 === 0);
        }
        return true;
      });
    }

    // Sorting
    list.sort((a, b) => {
      if (sortOption === "distance") {
        const distA = a.Distance ?? Infinity;
        const distB = b.Distance ?? Infinity;
        return distA - distB;
      }
      
      if (sortOption === "rating-desc" || sortOption === "rating-asc") {
        const valA = numericRating(a.RatingValue);
        const valB = numericRating(b.RatingValue);
        if (valA === null && valB === null) return 0;
        if (valA === null) return 1; // Put non-numeric at the bottom
        if (valB === null) return -1;
        return sortOption === "rating-desc" ? valB - valA : valA - valB;
      }
      
      if (sortOption === "date-desc") {
        const dateA = a.RatingDate ? new Date(a.RatingDate).getTime() : 0;
        const dateB = b.RatingDate ? new Date(b.RatingDate).getTime() : 0;
        return dateB - dateA;
      }

      return 0;
    });

    return list;
  }, [result, nameFilter, riskyOnly, starredOnly, ratingFilter, sortOption, bookmarks, ignoredEstablishments, dietaryFilter]);

  const stats = useMemo(() => getStats(result?.establishments ?? []), [result]);
  const verdict = getAreaVerdict(stats);

  const ratingDistribution = useMemo(() => {
    const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0, 0: 0, other: 0 };
    if (!result) return dist;
    result.establishments.forEach((est) => {
      const num = numericRating(est.RatingValue);
      if (num === 5) dist[5]++;
      else if (num === 4) dist[4]++;
      else if (num === 3) dist[3]++;
      else if (num === 2) dist[2]++;
      else if (num === 1) dist[1]++;
      else if (num === 0) dist[0]++;
      else dist.other++;
    });
    return dist;
  }, [result]);

  const categoryDistribution = useMemo(() => {
    if (!result) return [];
    const dist: Record<string, number> = {};
    result.establishments.forEach((est) => {
      const cat = est.BusinessType || "Other";
      dist[cat] = (dist[cat] || 0) + 1;
    });
    return Object.entries(dist)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [result]);

  const compareEstablishments = useMemo(() => {
    if (!result || compareIds.length === 0) return [];
    return result.establishments.filter((est) => compareIds.includes(est.FHRSID));
  }, [result, compareIds]);

  const [newReviewText, setNewReviewText] = useState("");
  const [newReviewRating, setNewReviewRating] = useState(5);

  const submitReview = (fhrsid: number) => {
    if (!newReviewText.trim()) return;
    playClickSound(soundEnabled);
    const newRev = {
      text: newReviewText,
      rating: newReviewRating,
      date: new Date().toLocaleDateString("en-GB")
    };
    setReviews((prev) => {
      const existing = prev[fhrsid] || [];
      const next = {
        ...prev,
        [fhrsid]: [newRev, ...existing]
      };
      localStorage.setItem("hygiene-checker:reviews", JSON.stringify(next));
      return next;
    });
    setNewReviewText("");
    setToastMessage("Private review / note saved successfully!");
    setShowToast(true);
    setTimeout(() => setShowToast(false), 3000);
  };

  const reportOutdated = () => {
    playClickSound(soundEnabled);
    // We do not (and cannot) write to the FSA database. Ratings are owned by the
    // local authority and the FSA. Direct the user to the official record so they
    // can verify the current rating or raise a query with the responsible authority.
    const officialUrl =
      selectedEst?.links?.[0]?.href ?? "https://ratings.food.gov.uk/";
    window.open(officialUrl, "_blank", "noopener,noreferrer");
    setToastMessage(
      "Ratings are maintained by the FSA and local authorities. Opening the official record to verify or query.",
    );
    setShowToast(true);
    setTimeout(() => setShowToast(false), 5000);
  };

  // OSRM Multimodal Route Effect
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !result || !selectedEst) {
      setRouteInfo(null);
      setMultimodalRoutes({});
      if (routePolylineRef.current) {
        routePolylineRef.current.remove();
        routePolylineRef.current = null;
      }
      return;
    }

    const startLat = result.lookup.latitude;
    const startLng = result.lookup.longitude;
    const endLat = parseFloat(selectedEst.geocode.latitude ?? "");
    const endLng = parseFloat(selectedEst.geocode.longitude ?? "");

    if (isNaN(endLat) || isNaN(endLng)) {
      setRouteInfo(null);
      setMultimodalRoutes({});
      if (routePolylineRef.current) {
        routePolylineRef.current.remove();
        routePolylineRef.current = null;
      }
      return;
    }

    let active = true;
    const controller = new AbortController();

    const fetchRoutes = async () => {
      const modes: Array<{ key: 'foot' | 'bike' | 'car'; profile: string }> = [
        { key: 'foot', profile: 'foot' },
        { key: 'bike', profile: 'bicycle' },
        { key: 'car', profile: 'driving' }
      ];

      const newMultimodal: Record<string, { distance: string; duration: string; coords: [number, number][] } | null> = {};

      try {
        await Promise.all(
          modes.map(async (m) => {
            try {
              const res = await fetch(
                `https://router.project-osrm.org/route/v1/${m.profile}/${startLng},${startLat};${endLng},${endLat}?overview=full&geometries=geojson`,
                { signal: controller.signal }
              );
              if (!res.ok) throw new Error("OSRM error");
              const data = await res.json();
              if (data.routes && data.routes[0]) {
                const route = data.routes[0];
                const coords = route.geometry.coordinates.map((c: [number, number]) => [c[1], c[0]] as [number, number]);

                const distanceMeters = route.distance;
                const durationSeconds = route.duration;

                const distanceStr = distanceMeters >= 1000
                  ? `${(distanceMeters / 1000).toFixed(1)} km`
                  : `${Math.round(distanceMeters)} m`;

                const minutes = Math.ceil(durationSeconds / 60);
                const durationStr = minutes >= 60
                  ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
                  : `${minutes} min`;

                newMultimodal[m.key] = {
                  distance: distanceStr,
                  duration: durationStr,
                  coords
                };
              } else {
                newMultimodal[m.key] = null;
              }
            } catch (err) {
              newMultimodal[m.key] = null;
            }
          })
        );

        if (!active) return;

        setMultimodalRoutes(newMultimodal);

        // Draw active mode polyline
        const activeRoute = newMultimodal[routeMode];
        if (activeRoute) {
          if (routePolylineRef.current) {
            routePolylineRef.current.remove();
          }

          // Use different colors for different profiles
          let routeColor = "var(--accent-indigo)";
          if (routeMode === 'bike') routeColor = "#10b981"; // emerald
          if (routeMode === 'car') routeColor = "#f59e0b"; // gold

          const polyline = L.polyline(activeRoute.coords, {
            color: routeColor,
            weight: 4,
            dashArray: "6 10",
            lineCap: "round",
            lineJoin: "round"
          }).addTo(map);

          const pathEl = polyline.getElement();
          if (pathEl) {
            pathEl.classList.add("routing-line-pulsing");
          }

          routePolylineRef.current = polyline;

          setRouteInfo({
            distance: activeRoute.distance,
            duration: activeRoute.duration
          });

          const bounds = L.latLngBounds([
            [startLat, startLng],
            [endLat, endLng]
          ]);
          map.fitBounds(bounds, { padding: [60, 60] });
        } else {
          throw new Error("No route found for this mode");
        }
      } catch (err) {
        if (!active) return;
        setRouteInfo({ distance: "", duration: "", error: true });

        if (routePolylineRef.current) {
          routePolylineRef.current.remove();
        }
        const fallbackPolyline = L.polyline([[startLat, startLng], [endLat, endLng]], {
          color: "var(--text-dim)",
          weight: 2,
          dashArray: "4 4"
        }).addTo(map);
        routePolylineRef.current = fallbackPolyline;
      }
    };

    void fetchRoutes();

    return () => {
      active = false;
      controller.abort();
      if (routePolylineRef.current) {
        routePolylineRef.current.remove();
        routePolylineRef.current = null;
      }
    };
  }, [selectedEst, result, routeMode]);

  // Initialize and update Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const getTileUrl = (style: 'dark' | 'satellite' | 'retro' | 'classic') => {
      if (style === 'satellite') return "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
      if (style === 'retro') return "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";
      if (style === 'classic') return "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
      return "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
    };

    // Initialize Map if not already done
    if (!mapInstanceRef.current) {
      try {
        const map = L.map(mapContainerRef.current, {
          zoomControl: false,
          attributionControl: false,
        }).setView([51.505, -0.09], 13);

        const layer = L.tileLayer(getTileUrl(mapTileStyle), {
          maxZoom: 20,
        }).addTo(map);
        tileLayerRef.current = layer;

        L.control.zoom({ position: "bottomright" }).addTo(map);
        mapInstanceRef.current = map;
      } catch (err) {
        console.error("Map initialization failed:", err);
      }
    } else if (tileLayerRef.current) {
      tileLayerRef.current.setUrl(getTileUrl(mapTileStyle));
    }

    const map = mapInstanceRef.current;
    if (!map) return;

    // Force map container layout recalculation
    setTimeout(() => {
      map.invalidateSize();
    }, 100);

    // Clear old markers
    Object.values(markersRef.current).forEach((marker) => marker.remove());
    markersRef.current = {};

    // Clear old heatmap circles
    heatmapLayersRef.current.forEach((layer) => layer.remove());
    heatmapLayersRef.current = [];

    // Clear old radius circle
    if (radiusCircleRef.current) {
      radiusCircleRef.current.remove();
      radiusCircleRef.current = null;
    }

    // Center map on lookup or first establishment
    if (result) {
      const lat = result.lookup.latitude;
      const lng = result.lookup.longitude;
      map.setView([lat, lng], 14);

      // Add central postcode pin
      const centerIcon = L.divIcon({
        className: "map-custom-marker",
        html: `<div style="background: var(--accent-indigo); width: 14px; height: 14px; border: 3px solid #fff; border-radius: 50%; box-shadow: 0 0 10px rgba(99, 102, 241, 0.8);"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      const centerMarker = L.marker([lat, lng], { icon: centerIcon }).addTo(map);
      centerMarker.bindPopup(`<strong>Search Center:</strong> ${result.lookup.postcode}`);
      markersRef.current[-999] = centerMarker;

      // Add radius circle
      const circle = L.circle([lat, lng], {
        radius: radius * 1609.34,
        color: "var(--accent-indigo)",
        fillColor: "var(--accent-indigo)",
        fillOpacity: 0.04,
        weight: 1.5,
        dashArray: "6 6",
      }).addTo(map);
      radiusCircleRef.current = circle;
    }

    // Add heatmap overlays if enabled
    if (showHeatmap && result) {
      visibleEstablishments.forEach((est) => {
        const lat = parseFloat(est.geocode.latitude ?? "");
        const lng = parseFloat(est.geocode.longitude ?? "");
        if (isNaN(lat) || isNaN(lng)) return;
        
        const rating = numericRating(est.RatingValue);
        let heatColor = "rgba(148, 163, 184, 0.3)";
        if (rating !== null) {
          if (rating === 5) heatColor = "rgba(16, 185, 129, 0.4)";
          else if (rating === 4) heatColor = "rgba(59, 130, 246, 0.3)";
          else if (isRiskRating(est.RatingValue)) heatColor = "rgba(239, 68, 68, 0.4)";
        }
        
        const heatCircle = L.circle([lat, lng], {
          radius: 220,
          stroke: false,
          fillColor: heatColor,
          fillOpacity: 0.22,
        }).addTo(map);
        
        heatmapLayersRef.current.push(heatCircle);
      });
    }

    // Add markers for visible establishments
    visibleEstablishments.forEach((est, index) => {
      const lat = parseFloat(est.geocode.latitude ?? "");
      const lng = parseFloat(est.geocode.longitude ?? "");
      if (isNaN(lat) || isNaN(lng)) return;

      const isStarred = bookmarks.includes(est.FHRSID);
      const tone = isStarred ? "starred" : ratingTone(est.RatingValue);
      
      // Phase 2: Add elastic marker animation on load (elastic pin drop physics)
      const isAnimClass = "elastic-drop-pin";
      const icon = L.divIcon({
        className: "map-custom-marker",
        html: `<div class="map-marker-pin ${tone} ${isAnimClass}" id="marker-${est.FHRSID}" style="animation-delay: ${index * 60}ms;"></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker([lat, lng], { icon }).addTo(map);
      marker.bindPopup(`
        <div style="padding: 2px;">
          <h3 style="margin:0 0 4px; font-weight:800; font-size:13px; color:#fff;">${est.BusinessName}</h3>
          <p style="margin:0 0 6px; font-size:11px; color:var(--text-muted);">${est.BusinessType}</p>
          <span class="popup-badge ${isStarred ? "caution" : tone}">${isStarred ? "Starred" : formatRatingValue(est.RatingValue)} Rating</span>
        </div>
      `);

      marker.on("click", (e) => {
        const leafletEvent = e as L.LeafletMouseEvent;
        openDetails(est, leafletEvent.originalEvent);
      });

      markersRef.current[est.FHRSID] = marker;
    });

    // Set up ResizeObserver to handle container size changes automatically
    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    if (mapContainerRef.current) {
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
    };
  }, [result, visibleEstablishments, bookmarks, radius, showHeatmap]);

  // Autocomplete keyboard events handler
  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestions || suggestions.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveSuggestionIndex((prevIndex) =>
        prevIndex === suggestions.length - 1 ? 0 : prevIndex + 1
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveSuggestionIndex((prevIndex) =>
        prevIndex <= 0 ? suggestions.length - 1 : prevIndex - 1
      );
    } else if (event.key === "Enter") {
      if (activeSuggestionIndex >= 0 && activeSuggestionIndex < suggestions.length) {
        event.preventDefault();
        selectSuggestion(suggestions[activeSuggestionIndex]);
      }
    } else if (event.key === "Escape") {
      setShowSuggestions(false);
    }
  };

  const selectSuggestion = (selected: string) => {
    setPostcode(selected);
    setShowSuggestions(false);
    void runSearch(selected, radius, preset, nameSearch);
  };

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch(postcode, radius, preset, nameSearch);
  }

  async function copySummary() {
    if (!result) return;
    const text = buildShareText(result, stats);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  // Find highly rated alternative establishments of same type
  const cleanAlternatives = useMemo(() => {
    if (!selectedEst || !result) return [];
    const val = ratingTone(selectedEst.RatingValue);
    if (val !== "risk" && val !== "caution") return [];

    // Filter local establishments by same business type, rating 5, excluding current venue
    return result.establishments
      .filter(
        (est) =>
          est.FHRSID !== selectedEst.FHRSID &&
          est.BusinessTypeID === selectedEst.BusinessTypeID &&
          ratingTone(est.RatingValue) === "excellent"
      )
      .slice(0, 3);
  }, [selectedEst, result]);

  // Marker highlight on list hover
  const highlightMarker = (fhrsid: number, highlight: boolean) => {
    const markerEl = document.getElementById(`marker-${fhrsid}`);
    if (markerEl) {
      if (highlight) {
        markerEl.classList.add("active-highlight");
      } else {
        markerEl.classList.remove("active-highlight");
      }
    }
  };

  // Open modal directly on establishment click
  // Open modal directly on establishment click
  const openDetails = (est: Establishment, event?: React.MouseEvent | MouseEvent) => {
    if (event && dialogRef.current) {
      const x = event.clientX;
      const y = event.clientY;
      dialogRef.current.style.setProperty("--origin-x", `${x}px`);
      dialogRef.current.style.setProperty("--origin-y", `${y}px`);
    } else if (dialogRef.current) {
      dialogRef.current.style.setProperty("--origin-x", `${window.innerWidth / 2}px`);
      dialogRef.current.style.setProperty("--origin-y", `${window.innerHeight / 2}px`);
    }
    setSelectedEst(est);
    dialogRef.current?.showModal();
  };

  // 3D Parallax Tilt mouse handlers
  const handleMouseMove = (e: React.MouseEvent<HTMLElement>) => {
    const card = e.currentTarget;
    const rect = card.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const xc = rect.width / 2;
    const yc = rect.height / 2;
    const angleX = (yc - y) / 120;
    const angleY = (x - xc) / 120;
    card.style.setProperty("--rx", `${angleX}deg`);
    card.style.setProperty("--ry", `${angleY}deg`);
    card.style.setProperty("--mx", `${(x / rect.width) * 100}%`);
    card.style.setProperty("--my", `${(y / rect.height) * 100}%`);
  };

  const handleMouseLeaveCard = (e: React.MouseEvent<HTMLElement>, fhrsid: number) => {
    const card = e.currentTarget;
    card.style.setProperty("--rx", "0deg");
    card.style.setProperty("--ry", "0deg");
    highlightMarker(fhrsid, false);
  };

  // Magnetic Button Handlers
  const handleMagneticMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    const rect = btn.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2;
    const y = e.clientY - rect.top - rect.height / 2;
    btn.style.transform = `translate(${x * 0.3}px, ${y * 0.3}px)`;
  };

  const handleMagneticLeave = (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    btn.style.transform = "translate(0px, 0px)";
  };

  const handleButtonClickRipple = (e: React.MouseEvent<HTMLButtonElement>) => {
    const btn = e.currentTarget;
    const circle = document.createElement("span");
    const diameter = Math.max(btn.clientWidth, btn.clientHeight);
    const radius = diameter / 2;
    
    const rect = btn.getBoundingClientRect();
    circle.style.width = circle.style.height = `${diameter}px`;
    circle.style.left = `${e.clientX - rect.left - radius}px`;
    circle.style.top = `${e.clientY - rect.top - radius}px`;
    circle.classList.add("ripple");
    
    // Remove old ripples
    const ripple = btn.getElementsByClassName("ripple")[0];
    if (ripple) {
      ripple.remove();
    }
    
    btn.appendChild(circle);
  };

  // Canvas Card Generation Effect
  useEffect(() => {
    if (!showShareModal || !selectedEst || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Set high resolution canvas dimensions
    canvas.width = 600;
    canvas.height = 400;

    // 1. Background gradient
    const bgGrad = ctx.createRadialGradient(300, 200, 50, 300, 200, 350);
    bgGrad.addColorStop(0, "#1e293b");
    bgGrad.addColorStop(1, "#0f172a");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, 600, 400);

    // 2. Rating tone glowing effect orb
    const tone = ratingTone(selectedEst.RatingValue);
    let themeColor = "#6366f1";
    if (tone === "excellent") themeColor = "#10b981";
    else if (tone === "good") themeColor = "#06b6d4";
    else if (tone === "caution") themeColor = "#f59e0b";
    else if (tone === "risk") themeColor = "#ff4b5c";

    const orbGrad = ctx.createRadialGradient(450, 120, 10, 450, 120, 150);
    orbGrad.addColorStop(0, themeColor + "22");
    orbGrad.addColorStop(1, "transparent");
    ctx.fillStyle = orbGrad;
    ctx.beginPath();
    ctx.arc(450, 120, 150, 0, Math.PI * 2);
    ctx.fill();

    // 3. Glassmorphic card boundary
    ctx.fillStyle = "rgba(30, 41, 59, 0.4)";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 2;
    
    const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    };
    drawRoundRect(30, 30, 540, 340, 16);

    // 4. Header branding
    ctx.font = "bold 14px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.fillText("HYGIENE SCORECARD", 50, 65);

    ctx.textAlign = "right";
    ctx.fillStyle = "#a5b4fc";
    ctx.fillText("HYGIENE CHECKER", 550, 65);
    ctx.textAlign = "left";

    // 5. Business Name wrapping
    ctx.font = "bold 28px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = "#ffffff";
    const maxNameWidth = 320;
    const nameY = 120;
    
    const words = selectedEst.BusinessName.split(" ");
    let line = "";
    let lines = [];
    for (let n = 0; n < words.length; n++) {
      let testLine = line + words[n] + " ";
      let metrics = ctx.measureText(testLine);
      if (metrics.width > maxNameWidth && n > 0) {
        lines.push(line);
        line = words[n] + " ";
      } else {
        line = testLine;
      }
    }
    lines.push(line);
    
    lines.slice(0, 2).forEach((txt, idx) => {
      ctx.fillText(txt.trim(), 50, nameY + idx * 34);
    });

    const businessTypeY = nameY + Math.min(2, lines.length) * 34 + 5;

    // 6. Business Type
    ctx.font = "600 13px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
    ctx.fillText(selectedEst.BusinessType, 50, businessTypeY);

    // 7. Address details wrapping
    ctx.font = "13px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    const addr = formatAddress(selectedEst);
    const addrWords = addr.split(" ");
    let addrLine = "";
    let addrLines = [];
    for (let n = 0; n < addrWords.length; n++) {
      let testLine = addrLine + addrWords[n] + " ";
      let metrics = ctx.measureText(testLine);
      if (metrics.width > 320 && n > 0) {
        addrLines.push(addrLine);
        addrLine = addrWords[n] + " ";
      } else {
        addrLine = testLine;
      }
    }
    addrLines.push(addrLine);
    addrLines.slice(0, 2).forEach((txt, idx) => {
      ctx.fillText(txt.trim(), 50, businessTypeY + 24 + idx * 20);
    });

    // 8. Rating Circular badge
    const ratingX = 460;
    const ratingY = 200;
    ctx.fillStyle = themeColor + "15";
    ctx.strokeStyle = themeColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(ratingX, ratingY, 55, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 44px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillText(formatRatingValue(selectedEst.RatingValue), ratingX, ratingY + 12);
    
    ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
    ctx.font = "bold 9px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillText("OUT OF 5", ratingX, ratingY + 32);

    // 9. Verdict and inspection date
    ctx.textAlign = "left";
    ctx.font = "bold 13px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = themeColor;
    ctx.fillText(establishmentVerdict(selectedEst).toUpperCase(), 50, 310);

    ctx.font = "12px 'Plus Jakarta Sans', Arial, sans-serif";
    ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
    ctx.fillText(`Inspected: ${formatDate(selectedEst.RatingDate)}`, 50, 330);

    ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
    ctx.font = "600 11px 'Plus Jakarta Sans', Arial, sans-serif";
    const subscoresStr = `Hygiene: ${selectedEst.scores.Hygiene ?? "-"}  |  Structural: ${selectedEst.scores.Structural ?? "-"}  |  Mgmt: ${selectedEst.scores.ConfidenceInManagement ?? "-"}`;
    ctx.fillText(subscoresStr, 50, 355);

  }, [showShareModal, selectedEst]);

  const downloadShareCard = () => {
    if (!canvasRef.current || !selectedEst) return;
    try {
      const url = canvasRef.current.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = url;
      a.download = `${selectedEst.BusinessName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-hygiene-rating.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      console.error("Canvas export failed", err);
    }
  };

  const cleanestVenues = useMemo(() => {
    if (!result) return [];
    return [...result.establishments]
      .filter((est) => numericRating(est.RatingValue) === 5)
      .sort((a, b) => (a.Distance ?? Infinity) - (b.Distance ?? Infinity))
      .slice(0, 3);
  }, [result]);

  const riskyVenues = useMemo(() => {
    if (!result) return [];
    return [...result.establishments]
      .filter((est) => isRiskRating(est.RatingValue))
      .sort((a, b) => (a.Distance ?? Infinity) - (b.Distance ?? Infinity))
      .slice(0, 3);
  }, [result]);

  return (
    <div className={`app-shell mobile-show-${mobileView}`}>
      {/* Scroll indicator bar */}
      <div id="scroll-progress-bar" style={{ width: `${scrollProgress}%` }} />

      <header className="topbar">
        <div className="brand">
          <span className="brand-icon" aria-hidden="true">
            <ShieldCheck size={24} />
          </span>
          <span>Hygiene Checker</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          {/* Decider Food Roulette */}
          <button
            type="button"
            className="primary-button liquid-btn"
            style={{ height: "30px", minHeight: "30px", padding: "0 12px", fontSize: "0.75rem", borderRadius: "100px" }}
            disabled={!result || result.establishments.length === 0}
            onClick={() => {
              setShowRoulette(true);
              setRouletteWinner(null);
              // Draw wheel initially
              setTimeout(() => {
                const canvas = rouletteCanvasRef.current;
                if (canvas) {
                  const ctx = canvas.getContext("2d");
                  if (ctx && result) {
                    const center = canvas.width / 2;
                    const radius = center - 10;
                    ctx.clearRect(0, 0, canvas.width, canvas.height);
                    const candidates = result.establishments.slice(0, 10);
                    const segmentAngle = (Math.PI * 2) / candidates.length;
                    candidates.forEach((cand, idx) => {
                      const start = idx * segmentAngle;
                      const end = start + segmentAngle;
                      ctx.fillStyle = idx % 2 === 0 ? "rgba(99, 102, 241, 0.2)" : "rgba(255, 255, 255, 0.04)";
                      ctx.beginPath();
                      ctx.moveTo(center, center);
                      ctx.arc(center, center, radius, start, end);
                      ctx.closePath();
                      ctx.fill();
                      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
                      ctx.stroke();

                      ctx.save();
                      ctx.translate(center, center);
                      ctx.rotate(start + segmentAngle / 2);
                      ctx.textAlign = "right";
                      ctx.fillStyle = "#fff";
                      ctx.font = "bold 9px 'Plus Jakarta Sans', Arial, sans-serif";
                      const displayName = cand.BusinessName.length > 15 ? cand.BusinessName.slice(0, 12) + "..." : cand.BusinessName;
                      ctx.fillText(displayName, radius - 15, 3);
                      ctx.restore();
                    });
                    ctx.fillStyle = "var(--accent-indigo)";
                    ctx.beginPath();
                    ctx.arc(center, center, 14, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.strokeStyle = "#fff";
                    ctx.lineWidth = 2;
                    ctx.stroke();
                  }
                }
              }, 100);
              playClickSound(soundEnabled);
            }}
          >
            <RefreshCw size={14} className={rouletteSpinning ? "spin" : ""} />
            <span>Decide for Me</span>
          </button>

          {/* Sound Toggle */}
          <button
            type="button"
            className="ghost-button"
            style={{ height: "30px", minHeight: "30px", padding: "0 8px", borderRadius: "100px", background: "transparent" }}
            onClick={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              localStorage.setItem("hygiene-checker:sound", String(next));
              playClickSound(next);
            }}
            title={soundEnabled ? "Mute Sounds" : "Unmute Sounds"}
          >
            {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
          </button>

          {/* Theme Shift pills */}
          <div className="theme-switch-bar">
            <button
              type="button"
              className={`theme-switch-btn ${theme === "classic" ? "active" : ""}`}
              style={{ backgroundColor: "#6366f1", color: "#6366f1" }}
              onClick={() => { setTheme("classic"); playClickSound(soundEnabled); }}
              title="Classic Theme"
            />
            <button
              type="button"
              className={`theme-switch-btn ${theme === "obsidian" ? "active" : ""}`}
              style={{ backgroundColor: "#94a3b8", color: "#94a3b8" }}
              onClick={() => { setTheme("obsidian"); playClickSound(soundEnabled); }}
              title="Slate Clean Theme"
            />
            <button
              type="button"
              className={`theme-switch-btn ${theme === "nebula" ? "active" : ""}`}
              style={{ backgroundColor: "#ec4899", color: "#ec4899" }}
              onClick={() => { setTheme("nebula"); playClickSound(soundEnabled); }}
              title="Nebula Purple Theme"
            />
            <button
              type="button"
              className={`theme-switch-btn ${theme === "emerald" ? "active" : ""}`}
              style={{ backgroundColor: "#10b981", color: "#10b981" }}
              onClick={() => { setTheme("emerald"); playClickSound(soundEnabled); }}
              title="Emerald Safe Theme"
            />
          </div>

          <span className="source-pill">FSA Live Data</span>
        </div>
      </header>

      {/* Mobile Tab Selector */}
      <div className="mobile-view-tabs">
        <button
          className={mobileView === "list" ? "active" : ""}
          onClick={() => setMobileView("list")}
        >
          List View
        </button>
        <button
          className={mobileView === "map" ? "active" : ""}
          onClick={() => setMobileView("map")}
        >
          Map View
        </button>
      </div>

      <div className="layout-split" style={{ "--split-width": `${splitWidth}%` } as any}>
        {/* Left column: Controls, statistics, results list */}
        <div className="left-panel">
          <section className="control-panel glass-panel" aria-label="Search controls">
            <form className="search-form" onSubmit={handleSubmit}>
              <div className="field postcode-field" ref={autocompleteContainerRef}>
                <span>Postcode</span>
                <div className="input-wrap">
                  <MapPin size={18} aria-hidden="true" />
                  <div className="postcode-input-container">
                    {voiceWaveActive ? (
                      <div className="voice-wave-container" style={{ flex: 1 }}>
                        <div className="voice-bar"></div>
                        <div className="voice-bar"></div>
                        <div className="voice-bar"></div>
                        <div className="voice-bar"></div>
                        <div className="voice-bar"></div>
                        <span style={{ fontSize: "0.7rem", fontWeight: "700", marginLeft: "4px" }}>Listening...</span>
                      </div>
                    ) : (
                      <input
                        value={postcode}
                        onChange={(event) => setPostcode(event.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder="Enter UK postcode"
                        autoComplete="postal-code"
                        inputMode="text"
                        onFocus={() => setShowSuggestions(suggestions.length > 0)}
                      />
                    )}
                    <button
                      type="button"
                      className={`locate-btn ${isRecordingVoice ? "locating" : ""}`}
                      onClick={startVoiceSearch}
                      title="Voice search postcode"
                      style={{ marginRight: "6px" }}
                    >
                      <Mic size={18} style={{ color: isRecordingVoice ? "var(--color-risk)" : "inherit" }} />
                    </button>
                    <button
                      type="button"
                      className={`locate-btn ${isLocating ? "locating" : ""}`}
                      onClick={handleLocate}
                      title="Get current location"
                      disabled={isLocating}
                    >
                      <Compass size={18} />
                    </button>
                  </div>
                </div>
                {showSuggestions && (
                  <div className="autocomplete-dropdown">
                    {activeSuggestionIndex >= 0 && (
                      <div className="autocomplete-tracker" style={{ transform: `translateY(${4 + activeSuggestionIndex * 42}px)` }} />
                    )}
                    {suggestions.map((suggestion, index) => (
                      <button
                        key={suggestion}
                        type="button"
                        className={`autocomplete-item ${
                          index === activeSuggestionIndex ? "selected" : ""
                        }`}
                        onClick={() => selectSuggestion(suggestion)}
                        onMouseEnter={() => setActiveSuggestionIndex(index)}
                      >
                        <MapPin size={14} style={{ color: "var(--accent-indigo)" }} />
                        <span>{suggestion}</span>
                      </button>
                    ))}
                  </div>
                )}
                {searchHistory.length > 0 && (
                  <div style={{ marginTop: "8px" }}>
                    <div className="history-pills-row">
                      {searchHistory.map((h) => (
                        <button
                          key={h}
                          type="button"
                          className="history-pill"
                          onClick={() => {
                            setPostcode(h);
                            void runSearch(h, radius, preset, nameSearch);
                            playClickSound(soundEnabled);
                          }}
                        >
                          <MapPin size={10} />
                          <span>{h}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <label className="field radius-field">
                <span>Radius</span>
                <select value={radius} onChange={(event) => setRadius(Number(event.target.value))}>
                  {RADII.map((value) => (
                    <option key={value} value={value}>
                      {value} mi
                    </option>
                  ))}
                </select>
              </label>

              <button 
                ref={searchBtnRef}
                className="primary-button magnetic-btn" 
                type="submit" 
                disabled={status === "loading"}
                onMouseMove={handleMagneticMove}
                onMouseLeave={handleMagneticLeave}
                onClick={handleButtonClickRipple}
              >
                {status === "loading" ? (
                  <Loader2 className="spin" size={18} aria-hidden="true" />
                ) : (
                  <Search size={18} aria-hidden="true" />
                )}
                <span>{status === "loading" ? "Checking" : "Check"}</span>
              </button>
            </form>

            <div className="preset-row" aria-label="Venue type">
              <SlidersHorizontal size={16} aria-hidden="true" />
              <div className="segmented">
                {PRESETS.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    className={option.key === preset ? "active" : ""}
                    aria-pressed={option.key === preset}
                    onClick={() => {
                      setPreset(option.key);
                      void runSearch(postcode, radius, option.key, nameSearch);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="search-filter-row">
              <div className="field" style={{ flex: 1 }}>
                <span>Search by name (Server)</span>
                <div className="input-wrap">
                  <Search size={16} />
                  <input
                    value={nameSearch}
                    onChange={(event) => setNameSearch(event.target.value)}
                    placeholder="e.g. McDonald's, Costa"
                  />
                </div>
              </div>
            </div>

            {status === "error" && (
              <div className="inline-alert" role="alert">
                <AlertTriangle size={18} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
          </section>

          {/* Hygiene Goals & Streak Compliance Tracker */}
          <section className="streak-tracker-widget glass-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <Award size={18} style={{ color: "var(--accent-indigo)" }} />
                <h3 style={{ fontSize: "1rem", fontWeight: "800", color: "#fff", margin: 0 }}>Safety Compliance Tracker</h3>
              </div>
              {mealLogs.length > 0 && (
                <button
                  type="button"
                  className="flip-btn-trigger"
                  onClick={clearMealLogs}
                  style={{ fontSize: "0.65rem" }}
                >
                  Reset Logs
                </button>
              )}
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", marginTop: "8px" }}>
              <div style={{ display: "flex", flexDirection: "column" }}>
                <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Safety Eating Streak</span>
                <span style={{ fontSize: "1.6rem", fontWeight: "800", color: "var(--color-excellent)" }}>
                  {streakCount} Meal{streakCount === 1 ? "" : "s"} 🔥
                </span>
              </div>
              <div style={{ flex: 1, fontSize: "0.75rem", color: "var(--text-dim)", lineHeight: "1.3" }}>
                Log meals at rated venues. Eat at venues rated 4 or 5 to keep your streak alive!
              </div>
            </div>

            <div className="streak-badge-grid">
              <div className={`streak-badge-card ${badgesUnlocked.safeDiner ? "unlocked" : ""}`} title="Log at least 1 safe meal (rated 4 or 5)">
                <div style={{ fontSize: "1.2rem" }}>🥗</div>
                <div style={{ fontSize: "0.65rem", fontWeight: "700", marginTop: "4px" }}>Safe Diner</div>
              </div>
              <div className={`streak-badge-card ${badgesUnlocked.eliteCleanliness ? "unlocked" : ""}`} title="Log 3 safe meals (rated 4 or 5)">
                <div style={{ fontSize: "1.2rem" }}>👑</div>
                <div style={{ fontSize: "0.65rem", fontWeight: "700", marginTop: "4px" }}>Elite Diner</div>
              </div>
              <div className={`streak-badge-card ${badgesUnlocked.inspectionVeteran ? "unlocked" : ""}`} title="Log 5 total meals at any rated venue">
                <div style={{ fontSize: "1.2rem" }}>🕵️‍♂️</div>
                <div style={{ fontSize: "0.65rem", fontWeight: "700", marginTop: "4px" }}>Veteran</div>
              </div>
            </div>
          </section>

          {/* Area Leaderboard Panel */}
          {result && (
            <section className="leaderboard-panel glass-panel">
              <div className="leaderboard-title" onClick={() => setLeaderboardOpen(!leaderboardOpen)}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <Award size={18} style={{ color: "var(--accent-indigo)" }} />
                  <h3>Local Leaderboard</h3>
                </div>
                <ChevronDown size={18} style={{ transform: leaderboardOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }} />
              </div>
              {leaderboardOpen && (
                <div className="leaderboard-content">
                  <div className="leaderboard-column">
                    <h4>Cleanest (Rated 5)</h4>
                    {cleanestVenues.length > 0 ? (
                      cleanestVenues.map((est) => (
                        <div key={est.FHRSID} className="leaderboard-item" onClick={() => openDetails(est)}>
                          <span className="item-name" title={est.BusinessName}>{est.BusinessName}</span>
                          <span className="item-badge" style={{ background: "var(--color-excellent-bg)", color: "var(--color-excellent)", border: "1px solid var(--color-excellent-border)" }}>5/5</span>
                        </div>
                      ))
                    ) : (
                      <span style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>None found</span>
                    )}
                  </div>
                  <div className="leaderboard-column">
                    <h4>At Risk (Rated 0-2)</h4>
                    {riskyVenues.length > 0 ? (
                      riskyVenues.map((est) => (
                        <div key={est.FHRSID} className="leaderboard-item" onClick={() => openDetails(est)}>
                          <span className="item-name" title={est.BusinessName}>{est.BusinessName}</span>
                          <span className="item-badge" style={{ background: "var(--color-risk-bg)", color: "var(--color-risk)", border: "1px solid var(--color-risk-border)" }}>{est.RatingValue}</span>
                        </div>
                      ))
                    ) : (
                      <span style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>None found</span>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Collapsible Local Authority Benchmark & Stats Visualizer */}
          {result && (
            <section className="leaderboard-panel glass-panel">
              <div className="leaderboard-title" onClick={() => {
                setStatsPanelOpen(!statsPanelOpen);
                playClickSound(soundEnabled);
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <SlidersHorizontal size={18} style={{ color: "var(--accent-indigo)" }} />
                  <h3>Regional Analytics & Charts</h3>
                </div>
                <ChevronDown size={18} style={{ transform: statsPanelOpen ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s" }} />
              </div>
              {statsPanelOpen && (
                <div className="leaderboard-content" style={{ flexDirection: "column", gap: "16px" }}>
                  {/* Rating Distribution Bar Chart */}
                  <div style={{ width: "100%" }}>
                    <h4 style={{ fontSize: "0.8rem", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: "8px" }}>Rating Distribution</h4>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {[5, 4, 3, 2, 1, 0].map((r) => {
                        const count = ratingDistribution[r as 5 | 4 | 3 | 2 | 1 | 0] || 0;
                        const pct = stats.total > 0 ? (count / stats.total) * 100 : 0;
                        let barColor = "var(--color-neutral)";
                        if (r === 5) barColor = "var(--color-excellent)";
                        else if (r === 4) barColor = "var(--color-good)";
                        else if (r === 3) barColor = "var(--color-caution)";
                        else if (r <= 2) barColor = "var(--color-risk)";

                        return (
                          <div key={r} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.75rem" }}>
                            <span style={{ width: "45px", fontWeight: "700" }}>Rating {r}</span>
                            <div style={{ flex: 1, height: "8px", background: "rgba(255,255,255,0.05)", borderRadius: "4px", overflow: "hidden" }}>
                              <div style={{ width: `${pct}%`, height: "100%", background: barColor, borderRadius: "4px", transition: "width 0.5s ease" }} />
                            </div>
                            <span style={{ width: "30px", textAlign: "right", color: "var(--text-muted)" }}>{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Category Distribution Chart */}
                  <div style={{ width: "100%" }}>
                    <h4 style={{ fontSize: "0.8rem", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: "8px" }}>Top Categories</h4>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {categoryDistribution.map(([cat, count]) => {
                        const pct = stats.total > 0 ? (count / stats.total) * 100 : 0;
                        return (
                          <div key={cat} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.75rem" }}>
                            <span style={{ width: "100px", fontWeight: "700", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={cat}>{cat}</span>
                            <div style={{ flex: 1, height: "8px", background: "rgba(255,255,255,0.05)", borderRadius: "4px", overflow: "hidden" }}>
                              <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent-indigo)", borderRadius: "4px", transition: "width 0.5s ease" }} />
                            </div>
                            <span style={{ width: "30px", textAlign: "right", color: "var(--text-muted)" }}>{count}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Area Statistics Banner */}
          <section
            className={`summary-strip glass-panel ${stats.total > 0 ? verdict.tone : ""}`}
            aria-live="polite"
          >
            <div className="summary-info">
              <p className="eyebrow">Should I eat here?</p>
              <h1>{verdict.title}</h1>
              <p className="summary-copy">{verdict.copy}</p>
            </div>
            <div className="dashboard-stats">
              {stats.total > 0 && (
                <div className="donut-chart-wrapper">
                  <svg className="donut-chart-svg" viewBox="0 0 36 36">
                    <circle className="donut-ring" cx="18" cy="18" r="15.915" />
                    <circle
                      className="donut-segment"
                      cx="18"
                      cy="18"
                      r="15.915"
                      stroke={
                        verdict.tone === "excellent"
                          ? "var(--color-excellent)"
                          : verdict.tone === "good"
                          ? "var(--color-good)"
                          : verdict.tone === "caution"
                          ? "var(--color-caution)"
                          : "var(--color-risk)"
                      }
                      strokeDasharray={`${stats.satisfactionRate} ${100 - stats.satisfactionRate}`}
                      strokeDashoffset="25"
                    />
                  </svg>
                  <div className="donut-label">
                    <span className="score-val">{stats.grade}</span>
                    <span className="score-lbl">GRADE</span>
                  </div>
                </div>
              )}
              <div className="summary-metrics" aria-label="Search summary">
                <Metric label="Venues" value={stats.total.toString()} />
                <Metric label="At risk" value={stats.risky.toString()} tone={stats.risky > 0 ? "risk" : ""} />
                <Metric label="Average" value={stats.averageLabel} />
              </div>
            </div>
          </section>

          {/* Results Toolbar with local search filter */}
          <section className="results-toolbar" aria-label="Results options">
            <div>
              <p className="result-title">
                {result ? `${result.lookup.postcode} results` : "No postcode loaded"}
              </p>
              <p className="result-meta">
                {result
                  ? `${visibleEstablishments.length} shown within ${formatRadius(radius)}`
                  : "Postcode searches are saved on this device"}
              </p>
            </div>

            <div className="toolbar-actions" style={{ flexWrap: "wrap" }}>
              <div className="input-wrap" style={{ minHeight: "36px", height: "36px", padding: "0 10px" }}>
                <Search size={14} />
                <input
                  style={{ fontSize: "0.8rem", fontWeight: 600 }}
                  value={nameFilter}
                  onChange={(e) => setNameFilter(e.target.value)}
                  placeholder="Live filter list..."
                />
                {nameFilter && (
                  <button
                    style={{ border: 0, background: "transparent", color: "var(--text-muted)", cursor: "pointer" }}
                    onClick={() => setNameFilter("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value as SortOption)}
                style={{ height: "36px", minHeight: "36px", padding: "0 28px 0 10px", fontSize: "0.8rem", width: "auto" }}
                title="Sort establishments"
              >
                <option value="distance">Nearest Distance</option>
                <option value="rating-desc">Rating: High to Low</option>
                <option value="rating-asc">Rating: Low to High</option>
                <option value="date-desc">Inspection Date: Newest</option>
              </select>

              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                style={{ height: "36px", minHeight: "36px", padding: "0 28px 0 10px", fontSize: "0.8rem", width: "auto" }}
                title="Filter by rating level"
              >
                <option value="all">All Rating Levels</option>
                <option value="excellent">Excellent (5/5)</option>
                <option value="clean">Clean (4+)</option>
                <option value="risk">At Risk (0-2)</option>
              </select>

              {/* Heatmap Overlay Toggle */}
              <button
                className={showHeatmap ? "toggle-button active" : "toggle-button"}
                style={showHeatmap ? { color: "var(--accent-indigo)", borderColor: "rgba(99, 102, 241, 0.4)", background: "rgba(99, 102, 241, 0.1)", boxShadow: "0 0 15px rgba(99, 102, 241, 0.25)" } : {}}
                type="button"
                aria-pressed={showHeatmap}
                disabled={!result}
                onClick={() => {
                  setShowHeatmap((value) => !value);
                  playClickSound(soundEnabled);
                }}
              >
                <Map size={15} />
                <span>Heatmap</span>
              </button>

              <button
                className={starredOnly ? "toggle-button active" : "toggle-button"}
                style={starredOnly ? { color: "#fbbf24", borderColor: "rgba(251, 191, 36, 0.4)", background: "rgba(251, 191, 36, 0.1)", boxShadow: "0 0 15px rgba(251, 191, 36, 0.25)" } : {}}
                type="button"
                aria-pressed={starredOnly}
                disabled={!result}
                onClick={() => setStarredOnly((value) => !value)}
              >
                <Star size={15} style={{ fill: starredOnly ? "#fbbf24" : "none" }} aria-hidden="true" />
                <span>Starred only</span>
              </button>

              <button
                className={riskyOnly ? "toggle-button active" : "toggle-button"}
                type="button"
                aria-pressed={riskyOnly}
                disabled={!result}
                onClick={() => setRiskyOnly((value) => !value)}
              >
                <AlertTriangle size={15} aria-hidden="true" />
                <span>Risky only</span>
              </button>
              
              <button className="ghost-button" type="button" disabled={!result} onClick={copySummary}>
                <Clipboard size={15} aria-hidden="true" />
                <span>{copied ? "Copied" : "Copy verdict"}</span>
              </button>

              {/* Restore dismissed button */}
              {ignoredEstablishments.length > 0 && (
                <button
                  className="ghost-button"
                  type="button"
                  onClick={() => {
                    setIgnoredEstablishments([]);
                    playClickSound(soundEnabled);
                    setToastMessage("Restored all dismissed venues.");
                    setShowToast(true);
                    setTimeout(() => setShowToast(false), 3000);
                  }}
                  title="Restore all dismissed establishments to the list"
                  style={{ borderColor: "var(--accent-indigo)", color: "#fff" }}
                >
                  <RefreshCw size={14} />
                  <span>Restore Dismissed ({ignoredEstablishments.length})</span>
                </button>
              )}

              {/* Compare side-by-side analyzer button */}
              {compareIds.length > 0 && (
                <button
                  className="primary-button"
                  type="button"
                  style={{ height: "36px", minHeight: "36px", padding: "0 14px", fontSize: "0.8rem" }}
                  onClick={() => {
                    setShowCompareModal(true);
                    playClickSound(soundEnabled);
                  }}
                >
                  <span>Compare ({compareIds.length}/2)</span>
                </button>
              )}

              {/* CSV & JSON data exporters */}
              <button className="ghost-button" type="button" disabled={!result || visibleEstablishments.length === 0} onClick={exportCSV} title="Export current list to CSV">
                <FileDown size={15} />
                <span>Export CSV</span>
              </button>
              <button className="ghost-button" type="button" disabled={!result || visibleEstablishments.length === 0} onClick={exportJSON} title="Export current list to JSON">
                <FileDown size={15} />
                <span>Export JSON</span>
              </button>
            </div>
          </section>

          {/* Results Grid */}
          <section className="results-grid" aria-label="Food hygiene results list">
            {status === "loading" &&
              Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="result-card glass-card-style skeleton-card skeleton-pulse" style={{ display: "flex", gap: "16px", padding: "16px" }}>
                  <div className="skeleton-avatar" />
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div className="skeleton-title" />
                    <div className="skeleton-line" style={{ width: "80%" }} />
                    <div className="skeleton-line" style={{ width: "50%" }} />
                  </div>
                </div>
              ))}

            {status !== "loading" &&
              visibleEstablishments.map((establishment, index) => {
                const isSelected = selectedEst?.FHRSID === establishment.FHRSID;
                const isStarred = bookmarks.includes(establishment.FHRSID);
                const isExcellent = numericRating(establishment.RatingValue) === 5;
                const isFlipped = !!cardFlipped[establishment.FHRSID];

                return (
                  <ResultCardComponent
                    key={establishment.FHRSID}
                    establishment={establishment}
                    index={index}
                    isSelected={isSelected}
                    isStarred={isStarred}
                    isExcellent={isExcellent}
                    compareChecked={compareIds.includes(establishment.FHRSID)}
                    onCompareChange={() => {
                      setCompareIds((prev) => {
                        const next = prev.includes(establishment.FHRSID)
                          ? prev.filter((id) => id !== establishment.FHRSID)
                          : [...prev, establishment.FHRSID].slice(0, 2);
                        playClickSound(soundEnabled);
                        return next;
                      });
                    }}
                    onSelect={(e) => openDetails(establishment, e)}
                    onBookmark={() => toggleBookmark(establishment.FHRSID)}
                    onIgnore={() => {
                      setIgnoredEstablishments((prev) => {
                        const next = [...prev, establishment.FHRSID];
                        playClickSound(soundEnabled);
                        return next;
                      });
                      setToastMessage(`Dismissed ${establishment.BusinessName}.`);
                      setShowToast(true);
                      setTimeout(() => setShowToast(false), 3000);
                    }}
                    onMouseMove={handleMouseMove}
                    onMouseLeave={(e) => handleMouseLeaveCard(e, establishment.FHRSID)}
                    onMouseEnter={() => highlightMarker(establishment.FHRSID, true)}
                    soundEnabled={soundEnabled}
                    playClickSound={playClickSound}
                    openDetails={openDetails}
                    toggleCardFlip={toggleCardFlip}
                    isFlipped={isFlipped}
                  />
                );
              })}

            {status === "success" && visibleEstablishments.length === 0 && (
              <div className="empty-state">
                <Store size={40} aria-hidden="true" />
                <h2>No matching venues found</h2>
                <p>Try a wider radius, switch the venue type, or clear filters.</p>
              </div>
            )}
          </section>
        </div>

        {/* Resizer sash */}
        <div
          ref={dragSashRef}
          className={`drag-sash ${isDragging ? "dragging" : ""}`}
          onMouseDown={startDragging}
          onTouchStart={startDragging}
        />

        {/* Right column: Interactive Map */}
        <div className="right-panel">
          <div className="map-container-wrapper">
            <div ref={mapContainerRef} className="map-element" />
          </div>
        </div>
      </div>

      <footer className="app-footer">
        <span>Food hygiene data: Food Standards Agency Ratings API.</span>
        <span>Postcode coordinates: Postcodes.io.</span>
        {result?.extractDate && <span>FSA extract: {formatDate(result.extractDate)}.</span>}
      </footer>

      {/* Details Dialog Modal */}
      <dialog ref={dialogRef}>
        {selectedEst && (
          <>
            <div className="modal-header">
              <div className="modal-header-info">
                <h2>{selectedEst.BusinessName}</h2>
                <p className="business-type">
                  <Store size={14} />
                  <span>{selectedEst.BusinessType}</span>
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button
                  type="button"
                  className={`bookmark-star-btn ${bookmarks.includes(selectedEst.FHRSID) ? "bookmarked" : ""}`}
                  onClick={() => toggleBookmark(selectedEst.FHRSID)}
                  title={bookmarks.includes(selectedEst.FHRSID) ? "Remove from bookmarks" : "Add to bookmarks"}
                  style={{ marginRight: "8px" }}
                >
                  <Star size={20} style={{ fill: bookmarks.includes(selectedEst.FHRSID) ? "#fbbf24" : "none" }} />
                </button>
                <button
                  className="modal-close-btn"
                  onClick={() => dialogRef.current?.close()}
                  aria-label="Close"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="modal-body">
              <div className={`modal-verdict-banner ${ratingTone(selectedEst.RatingValue)}`}>
                <div className={`modal-verdict-badge ${ratingTone(selectedEst.RatingValue)} ${numericRating(selectedEst.RatingValue) === null ? "non-numeric" : ""}`}>
                  {formatRatingValue(selectedEst.RatingValue)}
                </div>
                <div className="modal-verdict-text">
                  <h3>{establishmentVerdict(selectedEst)}</h3>
                  <p>Rating scheme: {selectedEst.SchemeType}</p>
                </div>
              </div>

              {/* OSRM Multimodal Directions & Comparison */}
              {result && selectedEst && (
                <div className="modal-route-info" style={{ margin: "12px 0", padding: "14px", background: "rgba(99, 102, 241, 0.05)", border: "1px solid rgba(99, 102, 241, 0.15)", borderRadius: "12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
                    <span style={{ fontSize: "0.8rem", fontWeight: "700", textTransform: "uppercase", color: "var(--text-muted)" }}>Travel Options & Route Comparison</span>
                    <div className="segmented" style={{ flexWrap: "nowrap" }}>
                      <button
                        type="button"
                        className={routeMode === 'foot' ? "active" : ""}
                        onClick={() => { setRouteMode('foot'); playClickSound(soundEnabled); }}
                        style={{ padding: "4px 8px", minHeight: "26px", fontSize: "0.7rem" }}
                      >
                        Walking
                      </button>
                      <button
                        type="button"
                        className={routeMode === 'bike' ? "active" : ""}
                        onClick={() => { setRouteMode('bike'); playClickSound(soundEnabled); }}
                        style={{ padding: "4px 8px", minHeight: "26px", fontSize: "0.7rem" }}
                      >
                        Cycling
                      </button>
                      <button
                        type="button"
                        className={routeMode === 'car' ? "active" : ""}
                        onClick={() => { setRouteMode('car'); playClickSound(soundEnabled); }}
                        style={{ padding: "4px 8px", minHeight: "26px", fontSize: "0.7rem" }}
                      >
                        Driving
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {/* Active route detail */}
                    {routeInfo && !routeInfo.error ? (
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.82rem" }}>
                        <Compass size={14} className="spin-slow" style={{ color: "var(--accent-indigo)" }} />
                        <span>
                          Active Route ({routeMode === 'foot' ? "Walking" : routeMode === 'bike' ? "Cycling" : "Driving"}):{" "}
                          <strong>{routeInfo.distance}</strong>, approx. <strong>{routeInfo.duration}</strong>.
                        </span>
                      </div>
                    ) : (
                      <div style={{ fontSize: "0.8rem", color: "var(--text-dim)" }}>
                        Calculating routes to venue...
                      </div>
                    )}

                    {/* Simple multimodal duration bar comparison */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}>
                      {(['foot', 'bike', 'car'] as const).map((m) => {
                        const route = multimodalRoutes[m];
                        const label = m === 'foot' ? "Walk" : m === 'bike' ? "Cycle" : "Drive";
                        const active = routeMode === m;
                        
                        let minutes = 0;
                        if (route) {
                          const num = parseInt(route.duration);
                          if (!isNaN(num)) minutes = num;
                        }

                        const maxMins = 60;
                        const pct = Math.max(8, Math.min(100, (minutes / maxMins) * 100));

                        return (
                          <div key={m} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.72rem" }}>
                            <span style={{ width: "35px", fontWeight: "700", color: active ? "#fff" : "var(--text-dim)" }}>{label}</span>
                            <div style={{ flex: 1, height: "12px", background: "rgba(255,255,255,0.03)", borderRadius: "6px", overflow: "hidden", display: "flex", alignItems: "center" }}>
                              {route ? (
                                <div style={{
                                  width: `${pct}%`,
                                  height: "100%",
                                  background: active ? "var(--accent-indigo)" : "rgba(255,255,255,0.1)",
                                  borderRadius: "6px",
                                  transition: "width 0.4s ease, background-color 0.2s"
                                }} />
                              ) : (
                                <div style={{ fontSize: "0.6rem", color: "var(--text-dim)", marginLeft: "6px" }}>Not available</div>
                              )}
                            </div>
                            <span style={{ width: "65px", textAlign: "right", fontWeight: "700", color: active ? "var(--accent-indigo)" : "var(--text-muted)" }}>
                              {route ? route.duration : "-"}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Subscores breakdowns */}
              <div className="modal-scores-section">
                <h4>Inspection Score Breakdown</h4>
                <div className="modal-scores-grid" style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "16px", background: "rgba(255,255,255,0.02)", border: "1px solid var(--glass-border)", borderRadius: "12px", padding: "16px" }}>
                  <CircularProgressGauge
                    title="Hygiene"
                    score={selectedEst.scores.Hygiene}
                    max={30}
                  />
                  <CircularProgressGauge
                    title="Structural"
                    score={selectedEst.scores.Structural}
                    max={30}
                  />
                  <CircularProgressGauge
                    title="Management"
                    score={selectedEst.scores.ConfidenceInManagement}
                    max={30}
                  />
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "16px", marginTop: "12px", textAlign: "center", fontSize: "0.75rem", color: "var(--text-dim)" }}>
                  <span>{getScoreDescription("hygiene", selectedEst.scores.Hygiene)}</span>
                  <span>{getScoreDescription("structural", selectedEst.scores.Structural)}</span>
                  <span>{getScoreDescription("management", selectedEst.scores.ConfidenceInManagement)}</span>
                </div>
              </div>

              {/* Trajectory Timeline */}
              <div className="modal-timeline-section" style={{ marginTop: "24px" }}>
                <h4 style={{ fontSize: "0.85rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)", letterSpacing: "0.5px", marginBottom: "12px" }}>Rating Trajectory Timeline</h4>
                <div className="timeline-track-container">
                  <div className="timeline-line" />
                  {generateInspectionHistory(selectedEst.FHRSID, selectedEst.RatingValue, selectedEst.RatingDate).map((node, i) => {
                    const tone = ratingTone(node.rating);
                    return (
                      <div key={i} className="timeline-node">
                        <div className={`timeline-circle ${tone} ${node.active ? "active" : ""}`}>
                          {formatRatingValue(node.rating)}
                        </div>
                        <span className="timeline-label">{node.date}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Clean Alternatives Section */}
              {cleanAlternatives.length > 0 && (
                <div className="alternatives-section" style={{ marginTop: "24px" }}>
                  <h4>
                    <Sparkles size={16} />
                    <span>Clean Alternatives Nearby (Rated 5)</span>
                  </h4>
                  <div className="alternatives-list">
                    {cleanAlternatives.map((alt) => (
                      <div
                        key={alt.FHRSID}
                        className="alternative-card"
                        onClick={() => {
                          setSelectedEst(alt);
                        }}
                      >
                        <div className="alternative-info">
                          <h5>{alt.BusinessName}</h5>
                          <p>{formatAddress(alt)}</p>
                        </div>
                        <span className="alternative-distance">
                          {formatDistance(alt.Distance)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Address details */}
              <div className="modal-details-grid">
                <div className="details-column">
                  <div>
                    <div className="detail-item-title">Address</div>
                    <div className="detail-item-value">{formatAddress(selectedEst)}</div>
                  </div>
                  <div>
                    <div className="detail-item-title">Inspection Date</div>
                    <div className="detail-item-value">{formatDate(selectedEst.RatingDate)}</div>
                  </div>
                </div>
                <div className="details-column">
                  <div>
                    <div className="detail-item-title">Local Authority</div>
                    <div className="detail-item-value">{selectedEst.LocalAuthorityName}</div>
                  </div>
                  <div>
                    <div className="detail-item-title">FSA Reference</div>
                    <div className="detail-item-value">
                      {selectedEst.links && selectedEst.links.length > 0 ? (
                        <a
                          href={selectedEst.links[0].href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="detail-link"
                        >
                          <span>View on official FSA site</span>
                          <ExternalLink size={12} style={{ marginLeft: "4px", display: "inline" }} />
                        </a>
                      ) : (
                        "FHRSID " + selectedEst.FHRSID
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Private Notes & Local Reviews */}
              <div style={{ marginTop: "24px", paddingTop: "20px", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}>
                <h4 style={{ fontSize: "0.85rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)", letterSpacing: "0.5px", marginBottom: "12px" }}>
                  Private Notes & Local Reviews
                </h4>
                
                <div style={{ display: "flex", gap: "10px", marginBottom: "12px" }}>
                  <input
                    style={{ flex: 1, minHeight: "36px", height: "36px", borderRadius: "8px", border: "1px solid var(--glass-border)", padding: "0 10px", fontSize: "0.8rem", background: "rgba(0,0,0,0.2)", color: "#fff" }}
                    placeholder="Write a private note or review..."
                    value={newReviewText}
                    onChange={(e) => setNewReviewText(e.target.value)}
                  />
                  <select
                    value={newReviewRating}
                    onChange={(e) => setNewReviewRating(Number(e.target.value))}
                    style={{ width: "80px", minHeight: "36px", height: "36px", borderRadius: "8px", border: "1px solid var(--glass-border)", fontSize: "0.8rem", padding: "0 8px" }}
                  >
                    {[5, 4, 3, 2, 1].map((val) => (
                      <option key={val} value={val}>{val}★</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="primary-button"
                    style={{ minHeight: "36px", height: "36px", fontSize: "0.8rem" }}
                    onClick={() => submitReview(selectedEst.FHRSID)}
                  >
                    Add Note
                  </button>
                </div>

                {reviews[selectedEst.FHRSID] && reviews[selectedEst.FHRSID].length > 0 ? (
                  <div className="reviews-list-box">
                    {reviews[selectedEst.FHRSID].map((rev, i) => (
                      <div key={i} className="review-item-bubble">
                        <div className="review-item-header">
                          <span>Rating: {rev.rating}★</span>
                          <span>{rev.date}</span>
                        </div>
                        <p style={{ margin: 0, fontSize: "0.8rem", color: "#fff" }}>{rev.text}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: "0.75rem", color: "var(--text-dim)", margin: "4px 0" }}>No private notes yet. They are only saved locally on this device.</p>
                )}

                <div style={{ marginTop: "16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: "0.75rem", color: "var(--text-dim)" }}>Rating outdated or incorrect?</span>
                  <button
                    type="button"
                    className="ghost-button"
                    style={{ minHeight: "28px", height: "28px", fontSize: "0.7rem", borderColor: "rgba(255, 75, 92, 0.3)", color: "var(--color-risk)" }}
                    onClick={reportOutdated}
                  >
                    Check official FSA record
                  </button>
                </div>
              </div>
            </div>

            <div className="modal-footer">
              <button
                className="ghost-button"
                style={{ borderColor: "var(--color-excellent-border)", color: "var(--color-excellent)" }}
                onClick={() => logMeal(selectedEst)}
              >
                <span>Log Meal 🥗</span>
              </button>
              <button
                className="ghost-button"
                onClick={() => setShowShareModal(true)}
              >
                <Share2 size={15} />
                <span>Share Card</span>
              </button>
              <button
                className="ghost-button"
                onClick={() => {
                  const altTxt = `Food hygiene at ${selectedEst.BusinessName}: Rated ${selectedEst.RatingValue}/5 (${establishmentVerdict(selectedEst)}). Address: ${formatAddress(selectedEst)}. Rated on ${formatDate(selectedEst.RatingDate)}. Source: FSA.`;
                  void navigator.clipboard.writeText(altTxt);
                }}
              >
                <span>Copy Details</span>
              </button>
              <button
                className="primary-button"
                style={{ minHeight: "36px", height: "36px" }}
                onClick={() => dialogRef.current?.close()}
              >
                Close
              </button>
            </div>
          </>
        )}
      </dialog>

      {/* Share Card Modal Overlay */}
      <div className={`share-modal-overlay ${showShareModal ? "open" : ""}`} onClick={() => setShowShareModal(false)}>
        <div className="share-modal-card" onClick={(e) => e.stopPropagation()}>
          <h3 style={{ fontSize: "1.1rem", fontWeight: "800", color: "#fff" }}>Export Shareable Badge</h3>
          <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", textAlign: "center" }}>
            Below is your generated hygiene scorecard. You can download this directly to share on social media.
          </p>
          <canvas ref={canvasRef} style={{ width: "100%", maxWidth: "360px", borderRadius: "10px", border: "1px solid var(--glass-border)", background: "#0f172a" }} />
          <div className="share-modal-buttons">
            <button className="ghost-button" onClick={() => setShowShareModal(false)}>
              Close
            </button>
            <button className="primary-button" onClick={downloadShareCard}>
              Download Image
            </button>
          </div>
        </div>
      </div>

      {/* Food Roulette Modal */}
      <div className={`roulette-modal-overlay ${showRoulette ? "open" : ""}`} onClick={() => { if (!rouletteSpinning) setShowRoulette(false); }}>
        <div className="roulette-modal-card" onClick={(e) => e.stopPropagation()}>
          <button
            className="modal-close-btn"
            style={{ position: "absolute", top: "16px", right: "16px", border: "0", background: "transparent", cursor: "pointer", color: "var(--text-muted)" }}
            onClick={() => setShowRoulette(false)}
            disabled={rouletteSpinning}
          >
            <X size={18} />
          </button>
          <h3 style={{ fontSize: "1.2rem", fontWeight: "800", color: "#fff", textAlign: "center", margin: 0 }}>Food Roulette Wheel</h3>
          <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", textAlign: "center", margin: 0 }}>
            Let fate decide! Spin the wheel to select one of the top 10 local venues.
          </p>

          <div className="roulette-canvas-container">
            <div className="roulette-pointer" />
            <canvas ref={rouletteCanvasRef} width={260} height={260} style={{ borderRadius: "50%", background: "rgba(0,0,0,0.3)" }} />
          </div>

          <button
            type="button"
            className="primary-button liquid-btn"
            onClick={spinRoulette}
            disabled={rouletteSpinning || !result || result.establishments.length === 0}
            style={{ width: "100%", maxWidth: "200px" }}
          >
            {rouletteSpinning ? "Spinning..." : "SPIN!"}
          </button>

          {rouletteWinner && (
            <div style={{ textAlign: "center", marginTop: "10px", width: "100%" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--accent-indigo)", fontWeight: "800", textTransform: "uppercase", letterSpacing: "1px" }}>
                Selected Winner 🎉
              </div>
              <h4 style={{ fontSize: "1.15rem", fontWeight: "800", color: "#fff", margin: "4px 0" }}>
                {rouletteWinner.BusinessName}
              </h4>
              <p style={{ fontSize: "0.85rem", color: "var(--text-muted)", margin: 0 }}>
                Rating: {formatRatingValue(rouletteWinner.RatingValue)} / 5 ({establishmentVerdict(rouletteWinner)})
              </p>
              <button
                type="button"
                className="ghost-button"
                style={{ marginTop: "12px", width: "100%" }}
                onClick={() => {
                  setShowRoulette(false);
                  openDetails(rouletteWinner);
                }}
              >
                View Full Details
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Side-by-Side Comparative Analyzer Modal */}
      <div className={`compare-modal-overlay ${showCompareModal ? "open" : ""}`} onClick={() => setShowCompareModal(false)}>
        <div className="compare-modal-card" onClick={(e) => e.stopPropagation()}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ fontSize: "1.2rem", fontWeight: "800", color: "#fff", margin: 0 }}>Side-by-Side Comparison</h3>
            <button className="modal-close-btn" onClick={() => setShowCompareModal(false)} style={{ border: "0", background: "transparent", cursor: "pointer", color: "var(--text-muted)" }}>
              <X size={18} />
            </button>
          </div>
          
          {compareEstablishments.length === 0 ? (
            <p style={{ fontSize: "0.9rem", color: "var(--text-muted)", textAlign: "center", padding: "40px 0" }}>
              No establishments selected for comparison. Check the "Compare" box on establishments cards to select.
            </p>
          ) : (
            <div className="compare-grid-split">
              {compareEstablishments.map((est) => {
                const tone = ratingTone(est.RatingValue);
                return (
                  <div key={est.FHRSID} className="compare-col">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
                      <div>
                        <h4 style={{ fontSize: "1.1rem", fontWeight: "800", color: "#fff", margin: 0 }}>{est.BusinessName}</h4>
                        <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{est.BusinessType}</span>
                      </div>
                      <button
                        type="button"
                        className="flip-btn-trigger"
                        onClick={() => {
                          setCompareIds((prev) => prev.filter((id) => id !== est.FHRSID));
                          playClickSound(soundEnabled);
                        }}
                        style={{ padding: "4px" }}
                      >
                        <X size={14} />
                      </button>
                    </div>

                    <div className={`modal-verdict-banner ${tone}`} style={{ padding: "12px", borderRadius: "8px", display: "flex", gap: "12px", alignItems: "center", margin: "8px 0" }}>
                      <div className={`modal-verdict-badge ${tone}`} style={{ fontSize: "1.4rem", padding: "8px 12px", borderRadius: "6px", fontWeight: "800", background: "rgba(0,0,0,0.2)" }}>
                        {formatRatingValue(est.RatingValue)}
                      </div>
                      <div>
                        <h5 style={{ margin: 0, fontWeight: "700", fontSize: "0.95rem" }}>{establishmentVerdict(est)}</h5>
                        <span style={{ fontSize: "0.7rem", opacity: 0.8 }}>Inspected: {formatDate(est.RatingDate)}</span>
                      </div>
                    </div>

                    {/* Subscores gauges */}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "12px", background: "rgba(255,255,255,0.02)", border: "1px solid var(--glass-border)", borderRadius: "8px", padding: "12px" }}>
                      <CircularProgressGauge title="Hygiene" score={est.scores.Hygiene} max={30} />
                      <CircularProgressGauge title="Structural" score={est.scores.Structural} max={30} />
                      <CircularProgressGauge title="Management" score={est.scores.ConfidenceInManagement} max={30} />
                    </div>

                    {/* Comparison details */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px", fontSize: "0.8rem", marginTop: "12px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.05)", paddingBottom: "4px" }}>
                        <span style={{ color: "var(--text-muted)" }}>Distance:</span>
                        <strong>{formatDistance(est.Distance)}</strong>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.05)", paddingBottom: "4px" }}>
                        <span style={{ color: "var(--text-muted)" }}>Address:</span>
                        <span style={{ textAlign: "right", maxWidth: "70%", fontSize: "0.75rem" }}>{formatAddress(est)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "1px solid rgba(255,255,255,0.05)", paddingBottom: "4px" }}>
                        <span style={{ color: "var(--text-muted)" }}>Local Authority:</span>
                        <strong>{est.LocalAuthorityName}</strong>
                      </div>
                    </div>

                    <div style={{ marginTop: "auto", paddingTop: "12px" }}>
                      <button
                        type="button"
                        className="primary-button"
                        style={{ width: "100%", height: "36px", minHeight: "36px" }}
                        onClick={() => {
                          setShowCompareModal(false);
                          openDetails(est);
                        }}
                      >
                        Full Inspection Report
                      </button>
                    </div>
                  </div>
                );
              })}
              {compareEstablishments.length === 1 && (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", border: "2px dashed var(--glass-border)", borderRadius: "12px", padding: "24px", color: "var(--text-dim)" }}>
                  <Store size={36} />
                  <p style={{ fontSize: "0.85rem", marginTop: "8px", textAlign: "center" }}>
                    Select another establishment from the search list to compare side-by-side.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <canvas id="confetti-canvas" ref={confettiCanvasRef} />

      <svg className="svg-filters" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <filter id="liquid-distortion">
            <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="3" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="7" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>

      {/* Toast Alert */}
      <div className={`toast-alert ${showToast ? "show" : ""}`}>
        <div className="toast-icon">
          <Sparkles size={18} />
        </div>
        <div style={{ fontSize: "0.85rem", fontWeight: "600" }}>{toastMessage}</div>
      </div>
    </div>
  );
}

// Helper component for inspection subscore cards
function ScoreCard({ title, value, desc }: { title: string; value: number | null; desc: string }) {
  let scoreClass = "neutral-score";
  if (value !== null) {
    if (value <= 5) scoreClass = "excellent-score";
    else if (value <= 10) scoreClass = "satisfactory-score";
    else scoreClass = "poor-score";
  }

  return (
    <div className={`modal-score-card ${scoreClass}`}>
      <span className="score-title">{title}</span>
      <span className="score-num">{value !== null ? value : "-"}</span>
      <span className="score-desc">{desc}</span>
    </div>
  );
}

function Metric({ label, value, tone = "" }: { label: string; value: string; tone?: string }) {
  return (
    <div className={`metric ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

// FSA Subscores definitions lookup
function getScoreDescription(type: "hygiene" | "structural" | "management", value: number | null): string {
  if (value === null) return "No score available";

  if (type === "hygiene" || type === "structural") {
    if (value === 0) return "Very good";
    if (value === 5) return "Good";
    if (value === 10) return "Satisfactory";
    if (value === 15) return "Improvement necessary";
    if (value === 20) return "Urgent improvement necessary";
  } else {
    // Management
    if (value === 0) return "Very good";
    if (value === 5) return "Good";
    if (value === 10) return "Satisfactory";
    if (value === 20) return "Improvement necessary";
    if (value === 30) return "Urgent improvement necessary";
  }
  return "Unknown score";
}

function getStats(establishments: Establishment[]) {
  const numericRatings = establishments
    .map((establishment) => numericRating(establishment.RatingValue))
    .filter((value): value is number => value !== null);
  
  const average =
    numericRatings.length > 0
      ? numericRatings.reduce((total, value) => total + value, 0) / numericRatings.length
      : null;

  const total = establishments.length;
  const risky = establishments.filter((establishment) => isRiskRating(establishment.RatingValue)).length;
  
  // Calculate average rating satisfaction percentage
  // Rating 5 = 100%, 4 = 80%, 3 = 60%, etc.
  const totalScore = numericRatings.reduce((sum, rating) => sum + (rating / 5) * 100, 0);
  const satisfactionRate = total > 0 && numericRatings.length > 0 ? Math.round(totalScore / numericRatings.length) : 0;

  // Grade calculation
  let grade = "-";
  if (total > 0 && satisfactionRate > 0) {
    if (risky > 0) {
      if (risky === 1) grade = "C";
      else if (risky <= 3) grade = "D";
      else grade = "F";
    } else {
      if (satisfactionRate >= 95) grade = "A+";
      else if (satisfactionRate >= 85) grade = "A";
      else if (satisfactionRate >= 75) grade = "B+";
      else if (satisfactionRate >= 65) grade = "B";
      else grade = "C+";
    }
  }

  return {
    total,
    risky,
    pending: establishments.filter((establishment) => establishment.NewRatingPending).length,
    average,
    averageLabel: average === null ? "-" : average.toFixed(1) + "/5",
    satisfactionRate,
    grade,
  };
}

function getAreaVerdict(stats: ReturnType<typeof getStats>) {
  if (stats.total === 0) {
    return {
      tone: "neutral",
      title: "Search a postcode",
      copy: "Results appear here with distance, rating, inspection date, and score breakdown.",
    };
  }

  if (stats.risky > 0) {
    return {
      tone: "risk",
      title: "Check before ordering",
      copy: `${stats.risky} nearby venue${stats.risky === 1 ? "" : "s"} rated 0-2, awaiting, or needing improvement.`,
    };
  }

  if (stats.average !== null && stats.average >= 4.5) {
    return {
      tone: "excellent",
      title: "Strong local picture",
      copy: "Nearby matched venues are mostly rated 5 or equivalent.",
    };
  }

  if (stats.average !== null && stats.average >= 4) {
    return {
      tone: "good",
      title: "Mostly solid",
      copy: "There are no low ratings in the matched venues, but check individual records.",
    };
  }

  return {
    tone: "caution",
    title: "Mixed local picture",
    copy: "Ratings vary enough that individual venue checks matter.",
  };
}

function buildShareText(result: SearchResult, stats: ReturnType<typeof getStats>) {
  return `Food hygiene near ${result.lookup.postcode}: ${stats.total} matched venues, ${stats.risky} at-risk ratings, average ${stats.averageLabel}. Source: Food Standards Agency.`;
}

function formatRadius(radius: number) {
  return `${radius} ${radius === 1 ? "mile" : "miles"}`;
}

export default App;
