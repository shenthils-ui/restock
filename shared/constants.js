// Single constants file, referenced everywhere. Do not duplicate these values.

// 2: Meals module (mp_ tables + nutrition columns on items)
// 3: shop mode (frozen pack/section + check-off attribution on mp_list_item)
export const SCHEMA_VERSION = 3;
export const BACKUP_FORMAT_VERSION = 1;
export const BUNDLE_VERSION = 1;
export const PURCHASES_EXPORT_VERSION = 1;

export const MIN_PURCHASES_FOR_CADENCE = 3;
export const DUE_FACTOR = 1.0; // due when days_since_last >= median_gap * DUE_FACTOR
export const OVERDUE_FACTOR = 1.3;
export const SYNC_WINDOW_DAYS = 60; // rolling window included in every outgoing bundle
export const FUZZY_MAX_DISTANCE = 2; // Levenshtein, on normalized strings

export const BUNDLE_PREFIX = 'RSTK1:';
export const BUNDLE_TOKEN_RE = /RSTK1:([A-Za-z0-9_-]+)/;

export const DEFAULT_UNIT_WORDS = ['pack', 'box', 'kg', 'g', 'l', 'ml', 'pcs', 'bunch'];

export const DEFAULT_CATEGORIES = [
  'Vegetables', 'Fruit', 'Dairy & eggs', 'Protein', 'Grains & staples',
  'Nuts & seeds', 'Frozen', 'Snacks', 'Drinks', 'Household', 'Personal care', 'Other',
];

export const UNSORTED_CATEGORY = 'Unsorted';
